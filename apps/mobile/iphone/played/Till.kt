import app.intafaced.tap.Bill
import app.intafaced.tap.TillTag

/** The till's phone without its radio: the same tag as in our Android app. A line is the link on its screen, or what the other phone says to it. */
fun main(args: Array<String>) {
    var bill: String? = null
    val tag = TillTag({ bill }, { println("read") })
    for (line in generateSequence(::readLine)) {
        if (line.startsWith("bill")) {
            bill = Bill.of(line.removePrefix("bill").trim(), args[0])?.link
            tag.leave()
            println("= ${bill ?: "none"}")
        } else {
            val answer = tag.answer(line.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
            println("= " + answer.joinToString("") { "%02X".format(it) })
        }
    }
}
