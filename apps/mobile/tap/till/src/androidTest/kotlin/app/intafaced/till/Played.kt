package app.intafaced.till

import android.app.Instrumentation
import android.content.Intent
import android.net.LocalServerSocket
import android.os.Bundle

/**
 * Two emulators can't be held together. So this stands where the radio would be and nowhere else: each line that comes in is one command of the other
 * phone, and the line that goes out is what the installed app answers to it. When the line is cut, the phones are apart.
 */
class Played : Instrumentation() {
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun onStart() {
        targetContext.startActivity(Intent(targetContext, TillActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitForIdleSync()
        // An emulator has no NFC. The page is told that it has, because from here on it is as if it had.
        TillActivity.current?.hasNfc = { "ready" }
        val radio = LocalServerSocket("intafaced-till")
        while (true) radio.accept().use { near ->
            runCatching {
                for (command in near.inputStream.bufferedReader().lineSequence()) {
                    val answer = Offer.tag.answer(command.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
                    near.outputStream.write((answer.joinToString("") { "%02X".format(it) } + "\n").toByteArray())
                }
            }
            Offer.tag.leave()
        }
    }
}
