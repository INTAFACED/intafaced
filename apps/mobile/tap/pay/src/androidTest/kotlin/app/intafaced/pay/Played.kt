package app.intafaced.pay

import android.app.Instrumentation
import android.content.Intent
import android.net.LocalServerSocket
import android.os.Bundle
import app.intafaced.tap.readLink
import java.io.IOException

/**
 * The other end of the line in the till's `Played`. Whoever connects holds this phone to a till: each line that goes out is a command of the installed
 * app, the line that comes back is the till's answer, and `=` with what the app did ends it. When the line is cut, the phones are apart.
 */
class Played : Instrumentation() {
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun onStart() {
        val ready = Intent(targetContext, PayActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        startActivitySync(ready)
        val radio = LocalServerSocket("intafaced-pay")
        while (true) radio.accept().use { near ->
            targetContext.startActivity(ready)
            // Android reads a till only for the app that is in front.
            while (PayActivity.current?.hasWindowFocus() != true) Thread.sleep(50)
            val answers = near.inputStream.bufferedReader()
            fun send(line: String) = near.outputStream.write("$line\n".toByteArray())
            val did = checkNotNull(PayActivity.current).held {
                readLink { command ->
                    send(command.joinToString("") { "%02X".format(it) })
                    val answer = answers.readLine() ?: throw IOException("apart")
                    answer.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
                }
            }
            runCatching { send("=$did") }
        }
    }
}
