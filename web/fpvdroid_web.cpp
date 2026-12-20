// fpvDROID web: the page's side of the radio. A dedicated worker (web/site/worker.js) hosts this module;
// fpvDROID's Radio (native/radio) runs on pthreads exactly as on Android and the desktop.
//
// Threads: Radio's own (USB stream, DSP, decode), a command thread and a 500 ms status tick are pthreads.
// libusb forwards their USB calls to the module's main thread (the worker's), which must never block: the
// exports below only queue work. Events and frames go to the worker with MAIN_THREAD_ASYNC_EM_ASM.
//
// Commands (one line of text each), every one answered by a "reply" event:
//   usb3                 switch an 8812BU at USB 2 to USB 3 (it re-enumerates); text = wifi-sdr's result name
//   open                 bring the adapter up (~3 s) and watch at 20 MS/s (WebUSB cannot carry 40)
//   close | idle
//   scan [MHZ]           scan, then watch MHZ if found (or anyway), else the pilot being watched / the strongest
//   watch MHZ [hdz]      watch a channel; "hdz" decodes it as HDZero, otherwise analog
//   test RATE_SEL SECS   stream test (?debug)
#include <emscripten.h>
#include <emscripten/threading.h>
#include <libusb.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>

#include "radio.h"
#include "receiver.h"
#include "usbmode.h"

namespace {

std::unique_ptr<kp::Radio> g_radio;
std::mutex g_m;
std::condition_variable g_cv;
std::deque<std::string> g_cmds;
std::atomic<bool> g_frame_busy{false};
std::atomic<uint64_t> g_sent{0}, g_skipped{0};

void to_page(const std::string &json) {
  char *p = strdup(json.c_str());
  MAIN_THREAD_ASYNC_EM_ASM({ Module.onEvent(UTF8ToString($0)); _free($0); }, p);
}

std::string jstr(const std::string &s) {
  std::string o = "\"";
  for (char c : s) {
    if (c == '"' || c == '\\') o += '\\';
    if (static_cast<unsigned char>(c) < 0x20) continue;
    o += c;
  }
  return o + "\"";
}

void reply(const std::string &cmd, bool ok, const std::string &text) {
  to_page("{\"ev\":\"reply\",\"cmd\":" + jstr(cmd) + ",\"ok\":" + (ok ? "true" : "false") + ",\"text\":" +
          jstr(text) + "}");
}

// Decoder thread. One frame in flight to the page (it acks after painting); the rest are skipped.
void on_frame(const kp::Frame &f) {
  if (g_frame_busy.exchange(true)) {
    g_skipped++;
    return;
  }
  const size_t px = static_cast<size_t>(f.width) * f.height;
  auto *p = static_cast<uint32_t *>(std::malloc(px * 4));
  const auto *s = reinterpret_cast<const uint32_t *>(f.data);
  for (size_t i = 0; i < px; i++) p[i] = s[i] | 0xff000000u;  // RGBX -> opaque RGBA
  g_sent++;
  // Date.now(): the same clock on every thread and on the page (performance.now() is per thread)
  MAIN_THREAD_ASYNC_EM_ASM({ Module.onFrame(HEAPU8.slice($0, $0 + $1 * $2 * 4), $1, $2, $3); _free($0); }, p,
                           f.width, f.height, emscripten_date_now());
}

std::string port_path(libusb_device *d) {
  uint8_t ports[8];
  const int n = libusb_get_port_numbers(d, ports, 8);
  std::string s;
  for (int i = 0; i < n; i++) s += (i ? "." : "") + std::to_string(ports[i]);
  return s;
}

// The 8812BU enumerates at USB 2 after a plug; 40 MS/s scans need USB 3. Find the paired one and switch it.
std::string usb3() {
  libusb_context *ctx = nullptr;
  if (libusb_init(&ctx) != 0) return "Failed: libusb_init";
  libusb_device **list = nullptr;
  const ssize_t n = libusb_get_device_list(ctx, &list);
  int bus = -1, speed = 0;
  std::string port;
  for (ssize_t i = 0; i < n; i++) {
    libusb_device_descriptor dd{};
    if (libusb_get_device_descriptor(list[i], &dd) == 0 &&
        wsdr::realtek_pid(dd.idVendor, dd.idProduct) == wsdr::kPid8812bu) {
      bus = libusb_get_bus_number(list[i]);
      port = port_path(list[i]);
      speed = libusb_get_device_speed(list[i]);
      break;
    }
  }
  if (list) libusb_free_device_list(list, 1);
  libusb_exit(ctx);
  if (bus < 0) return "NotFound";
  if (speed >= LIBUSB_SPEED_SUPER) return "NotNeeded";
  std::string detail;
  const auto r = wsdr::request_usb3(wsdr::kPid8812bu, bus, port, &detail);
  return std::string(wsdr::usb3_switch_name(r)) + (detail.empty() ? "" : ": " + detail);
}

void run(const std::string &line) {
  std::istringstream in(line);
  std::string op;
  in >> op;
  try {
    if (op == "usb3") {
      reply(op, true, usb3());
    } else if (op == "open") {
      g_radio->open(-1);
      g_radio->set_watch_rate(2);
      reply(op, true, g_radio->superspeed() ? "USB 3" : "USB 2");
    } else if (op == "close") {
      g_radio->close();
      reply(op, true, "closed");
    } else if (op == "idle") {
      g_radio->idle();
      reply(op, true, "idle");
    } else if (op == "scan") {
      double mhz = 0;
      in >> mhz;
      g_radio->scan(mhz * 1e6);
      reply(op, true, "scanning");
    } else if (op == "watch") {
      double mhz = 0;
      std::string kind;
      in >> mhz >> kind;   // optional "hdz": watch as HDZero, else analog
      g_radio->watch(mhz * 1e6, kind == "hdz" ? kp::Kind::Hdz : kp::Kind::Analog);
      reply(op, true, "watching");
    } else if (op == "picture") {
      // comb smooth strips  (0/1 each): PictureOpts handed to the decoder
      int comb = 0, smooth = 0, strips = 0;
      in >> comb >> smooth >> strips;
      kp::PictureOpts p;
      p.comb = comb != 0;
      p.smooth_lines = smooth != 0;
      p.strips = strips != 0;
      g_radio->set_picture(p);
      reply(op, true, "picture");
    } else if (op == "hdz") {
      // osd hide  (0/1 each): HDZero OSD overlay and bad-block concealment
      int osd = 1, hide = 1;
      in >> osd >> hide;
      g_radio->set_osd_shown(osd != 0);
      g_radio->set_hdz_hide(hide != 0);
      reply(op, true, "hdz");
    } else if (op == "gain") {
      // db: <0 = let the radio choose (auto); otherwise fixed dB
      double db = -1;
      in >> db;
      g_radio->set_gain(db);
      reply(op, true, "gain");
    } else if (op == "diversity") {
      // off | combine | best
      std::string mode;
      in >> mode;
      kp::Diversity d = kp::Diversity::Off;
      if (mode == "combine") d = kp::Diversity::Combine;
      else if (mode == "best") d = kp::Diversity::Best;
      g_radio->set_diversity(d);
      reply(op, true, "diversity");
    } else if (op == "watchrate") {
      // rate_sel: 1 = 40 MS/s, 2 = 20 MS/s (set_watch_rate)
      int rate = 1;
      in >> rate;
      g_radio->set_watch_rate(rate);
      reply(op, true, "watchrate");
    } else if (op == "offsettune") {
      // 0/1: hardware centre beside the channel (off the chip's DC point); unavailable at 20 MS/s
      int on = 1;
      in >> on;
      g_radio->set_offset_tuning(on != 0);
      reply(op, true, "offsettune");
    } else if (op == "blindrepair") {
      // 0/1: undo the chip's DC filter's blind spot on the watched stream (blind_spot_repair)
      int on = 1;
      in >> on;
      g_radio->set_blind_spot_repair(on != 0);
      reply(op, true, "blindrepair");
    } else if (op == "sweep") {
      // Sweep the analog FPV span (5.30–6.00 GHz) for the spectrum page; backend sets Mode::Sweep.
      g_radio->sweep(kp::Sweep::kBandLo, kp::Sweep::kBandHi);
      reply(op, true, "sweeping");
    } else if (op == "spectrum") {
      // Pull the current band picture once (db bins, carriers, recognised signals).
      to_page("{\"ev\":\"spectrum\",\"json\":" + jstr(g_radio->spectrum_json(kp::Sweep::kBandLo, kp::Sweep::kBandHi)) + "}");
      reply(op, true, "spectrum");
    } else if (op == "test") {
      int r = 2;
      double secs = 20;
      in >> r >> secs;
      g_radio->stream_test(r, secs);
      reply(op, true, "stream test started");
    } else {
      reply(op, false, "unknown command");
    }
  } catch (const std::exception &e) {
    reply(op, false, e.what());
  }
}

}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE void kp_init() {
  if (g_radio) return;
  g_radio = std::make_unique<kp::Radio>(on_frame);
  std::thread([] {
    for (;;) {
      std::unique_lock<std::mutex> l(g_m);
      g_cv.wait(l, [] { return !g_cmds.empty(); });
      const std::string c = std::move(g_cmds.front());
      g_cmds.pop_front();
      l.unlock();
      run(c);
    }
  }).detach();
  std::thread([] {
    for (;;) {
      std::this_thread::sleep_for(std::chrono::milliseconds(500));
      to_page("{\"ev\":\"status\",\"t\":" + std::to_string(emscripten_date_now()) + ",\"sent\":" +
              std::to_string(g_sent.load()) + ",\"skipped\":" + std::to_string(g_skipped.load()) +
              ",\"st\":" + g_radio->status_json() + "}");
    }
  }).detach();
}

EMSCRIPTEN_KEEPALIVE void kp_cmd(const char *line) {
  {
    std::lock_guard<std::mutex> l(g_m);
    g_cmds.emplace_back(line);
  }
  g_cv.notify_one();
}

// The page painted the last frame.
EMSCRIPTEN_KEEPALIVE void kp_frame_ack() { g_frame_busy = false; }

// HDZero OSD font (0xAARRGGBB pixels in the wasm heap, w x h), handed over once at startup (worker decodes the
// goggles' BTFL_000.bmp). Mirrors Android's Engine.setOsdFont; without a font no OSD is drawn.
EMSCRIPTEN_KEEPALIVE void kp_set_osd_font(const uint32_t *argb, int w, int h) {
  if (g_radio) g_radio->set_osd_font(argb, w, h);
}

}  // extern "C"
