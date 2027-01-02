package app.intafaced.tap

/** What was held here isn't a tag with a link on it. */
class NotATill : Exception()

/** The phone that pays. `exchange` sends one command and gives back the answer. It throws when the phones come apart, and then nothing was read. */
fun readLink(exchange: (ByteArray) -> ByteArray): String {
    fun ask(command: String): ByteArray {
        val answer = exchange(bytes(command))
        if (answer.size < 2 || hex(answer.copyOfRange(answer.size - 2, answer.size)) != "9000") throw NotATill()
        return answer.copyOf(answer.size - 2)
    }

    fun read(at: Int, length: Int): ByteArray {
        val part = ask("00B0%04X%02X".format(at, length))
        if (part.isEmpty() || part.size > length) throw NotATill()
        return part
    }
    ask("00A4040007${TillTag.TAG}00")
    ask("00A4000C02${TillTag.CONTAINER}")
    val container = read(0, 15)
    if (container.size != 15 || container[7].toInt() != 4) throw NotATill()
    val atOnce = number(container, 3).coerceIn(15, 255)
    ask("00A4000C02${hex(container.copyOfRange(9, 11))}")
    val length = read(0, 2).let { if (it.size == 2) number(it, 0) else 0 }
    if (length !in 5..LONGEST) throw NotATill()
    var message = ByteArray(0)
    while (message.size < length) message += read(2 + message.size, minOf(atOnce, length - message.size))
    return linkIn(message)
}

private const val LONGEST = 1024
private val BEGINS = listOf("", "http://www.", "https://www.", "http://", "https://")

/** The first record, which has to be a link and nothing else. */
private fun linkIn(message: ByteArray): String {
    val length = message[2].toInt() and 0xFF
    val isLink = hex(message.copyOf(2)).let { it == "D101" || it == "9101" } && message[3].toInt() == 'U'.code
    if (!isLink || length < 1 || message.size < 4 + length) throw NotATill()
    val begins = BEGINS.getOrNull(message[4].toInt()) ?: throw NotATill()
    return begins + String(message, 5, length - 1, Charsets.UTF_8)
}

private fun number(from: ByteArray, at: Int) = (from[at].toInt() and 0xFF shl 8) or (from[at + 1].toInt() and 0xFF)
