package com.fpvdroid.app

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** The lines put together from several texts (strings.xml), word for word in English. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class StatusWordsTest {
    private val words = StatusWords(RuntimeEnvironment.getApplication())

    private fun figures(status: String, delay: String? = null) =
        words.figures(RadioStatus.parse("{$status}"), delay?.let { PictureDelay.parse("{$it}") })

    @Test
    fun figuresOfTheRadio() {
        assertEquals("USB 2 · 占用 0% · 掉落 0 · 重启 0 次", figures(""))
        assertEquals("USB 3 · 40 MS/s · 增益 30 dB · 占用 46% · 掉落 6 · 重启 1 次",
            figures(""""usb3":true,"watch_msps":40,"gain_auto":true,"gain_db":30,"dsp_load":0.456,"decode_load":0.2,
                "dropped":1,"stream_dropped":2,"decode_dropped":3,"restarts":1"""))
        // by hand the gain is on the slider above; 40 gave way to 20
        assertEquals("USB 3 · 20 MS/s （40 频繁掉帧，已回退） · 占用 0% · 掉落 0 · 重启 12 次",
            figures(""""usb3":true,"watch_msps":20,"fallback":true,"gain_db":12,"restarts":12"""))
    }

    @Test
    fun figuresOfThePictureAndTheAntennas() {
        val radio = "USB 2 · 占用 0% · 掉落 0 · 重启 0 次"
        val antennas = """"snr_a":24.4,"snr_b":18.6,"snr_c":26,"active":1"""
        val drawn = """"expected_top_ms":8.6,"expected_bottom_ms":7.2,"front":true,"refresh_hz":120"""
        assertEquals("$radio\n画面延迟 顶部 9 ms，底部 7 ms，直接绘制到屏幕 · 120 Hz 显示\n" +
            "天线 A 24 dB · B 19 dB · 合计 26 dB", figures(""""antennas":{"diversity":"combine",$antennas}""", drawn))
        assertEquals("$radio\n天线 A 24 dB · B 19 dB · 合并",
            figures(""""kind":"hdzero","antennas":{"diversity":"combine",$antennas}"""))
        assertEquals("$radio\n天线 A 24 dB · B 19 dB · 使用 B", figures(""""antennas":{"diversity":"best",$antennas}"""))
        assertEquals("nothing measured, one antenna", radio, figures(""""antennas":{"diversity":"off",$antennas}""", ""))
    }

    @Test
    fun whatIsWatched() {
        assertEquals("HDZero R4 · 5769 MHz", words.channel("R4", 5769.0, true))
        assertEquals("5772 MHz", words.channel(null, 5771.6, false))
        fun picture(video: String) = RadioStatus.parse("""{"video":{"locked":true,$video}}""").video!!
        assertEquals("NTSC · 60 帧/秒 · 27 dB", words.picture(picture(""""std":"NTSC","colour":true,"fps":59.94"""), 27.3))
        assertEquals("PAL · 黑白 · 50 帧/秒", words.picture(picture(""""std":"PAL","colour":false,"fps":50"""), null))
    }
}
