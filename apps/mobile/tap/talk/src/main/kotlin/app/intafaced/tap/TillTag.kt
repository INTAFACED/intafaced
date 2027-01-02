package app.intafaced.tap

private val NOT_FOUND = bytes("6A82")
private val WRONG = bytes("6A86")
private val OUTSIDE = bytes("6B00")
private val UNKNOWN = bytes("6D00")
private val DONE = bytes("9000")

/**
 * The till's phone, as the phone that is held to it sees it: a tag with one link on it that can only be read (NFC Forum, Type 4 Tag 2.0). Every phone
 * reads such a tag by itself, an iPhone too. `bill`: the link of the sale that stands on the screen right now. Null: there is nothing to pay here.
 */
class TillTag(private val bill: () -> String?, private val wasRead: () -> Unit = {}) {
    private var file: ByteArray? = null
    private var open: ByteArray? = null

    @Synchronized
    fun answer(command: ByteArray): ByteArray {
        if (command.size < 4 || command[0].toInt() != 0) return UNKNOWN
        return when (command[1].toInt() and 0xFF) {
            0xA4 -> select(command)
            0xB0 -> read(command)
            else -> UNKNOWN
        }
    }

    /** The phones are apart. Whoever comes next begins again. */
    @Synchronized
    fun leave() {
        file = null
        open = null
    }

    private fun select(command: ByteArray): ByteArray {
        val length = command.getOrElse(4) { 0 }.toInt() and 0xFF
        if (command.size < 5 + length) return WRONG
        val name = hex(command.copyOfRange(5, 5 + length))
        if (command[2].toInt() == 4) {
            leave()
            if (name != TAG) return NOT_FOUND
            // Taken once for the whole talk, so that a new sale on the screen can't mix two links into one.
            file = messageFile(bill() ?: return NOT_FOUND)
            return DONE
        }
        val message = file ?: return NOT_FOUND
        open = when (name) {
            CONTAINER -> container(message.size)
            MESSAGE -> message
            else -> return NOT_FOUND
        }
        return DONE
    }

    private fun read(command: ByteArray): ByteArray {
        val from = open ?: return NOT_FOUND
        val at = (command[2].toInt() and 0xFF shl 8) or (command[3].toInt() and 0xFF)
        if (at >= from.size) return OUTSIDE
        // Without a number, or with zero, as much as fits.
        val asked = command.getOrElse(4) { 0 }.toInt() and 0xFF
        val end = minOf(from.size, at + minOf(if (asked == 0) 256 else asked, MOST))
        if (from === file && end == from.size) wasRead()
        return from.copyOfRange(at, end) + DONE
    }

    companion object {
        internal const val TAG = "D2760000850101"
        internal const val CONTAINER = "E103"
        internal const val MESSAGE = "E104"
        private const val MOST = 0xF6

        private fun container(size: Int) = bytes("000F2000F600340406E104") + byteArrayOf((size shr 8).toByte(), size.toByte()) + bytes("00FF")

        private fun messageFile(link: String): ByteArray {
            require(link.startsWith("https://"))
            val address = link.removePrefix("https://").toByteArray(Charsets.US_ASCII)
            require(address.size < 255)
            val record = bytes("D101") + (address.size + 1).toByte() + 'U'.code.toByte() + 4 + address
            return byteArrayOf(0, record.size.toByte()) + record
        }
    }
}

internal fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
internal fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02X".format(it) }
