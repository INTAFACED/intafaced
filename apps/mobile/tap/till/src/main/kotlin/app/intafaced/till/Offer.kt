package app.intafaced.till

import android.nfc.cardemulation.HostApduService
import android.os.Bundle
import app.intafaced.tap.TillTag

/** The one bill that this phone holds out right now. The page says which, and only while it stands on the screen. */
internal object Offer {
    @Volatile
    var link: String? = null

    @Volatile
    var wasRead: () -> Unit = {}
    val tag = TillTag({ link }, { wasRead() })
}

/** Android asks here when another phone is held to this one. */
class TagService : HostApduService() {
    override fun processCommandApdu(command: ByteArray, extras: Bundle?): ByteArray = Offer.tag.answer(command)

    override fun onDeactivated(reason: Int) = Offer.tag.leave()
}
