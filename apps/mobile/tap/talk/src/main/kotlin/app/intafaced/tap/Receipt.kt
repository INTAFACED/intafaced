package app.intafaced.tap

import java.util.Base64

/** The receipt of a sale as a file. It is the only thing that the till's page can have written on the phone. */
class Receipt private constructor(val name: String, val pdf: ByteArray) {
    companion object {
        private val OURS = Regex("receipt-[0-9A-Za-z]{1,12}\\.pdf")

        /** Ours are a few thousand letters long. */
        private const val MOST = 1_000_000

        /** What the page says: a line with the name, and the file in base64. Null for everything that isn't exactly a receipt of ours. */
        fun of(said: String): Receipt? {
            val name = said.substringBefore('\n', "")
            if (said.length > MOST || !OURS.matches(name)) return null
            val pdf =
                try {
                    Base64.getDecoder().decode(said.substringAfter('\n'))
                } catch (_: IllegalArgumentException) {
                    return null
                }
            val words = pdf.toString(Charsets.ISO_8859_1)
            return if (words.startsWith("%PDF-") && words.trimEnd().endsWith("%%EOF")) Receipt(name, pdf) else null
        }
    }
}
