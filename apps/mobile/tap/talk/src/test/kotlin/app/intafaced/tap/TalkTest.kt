package app.intafaced.tap

import java.io.IOException
import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

private const val ORIGIN = "https://beta.intafaced.com"
private const val TO = "#to=0x00000000000000000000000000000000000000a1"

class TalkTest {
    private var onScreen: String? = null
    private var reads = 0
    private val till = TillTag({ onScreen }, { reads++ })

    private fun bill(n: Int) = "$ORIGIN/pay/sale_number_%04d$TO".format(n)

    @Test
    fun `fifty sales, and each phone gets the one on the screen, also after the phones came apart at any word`() {
        for (n in 1..50) {
            onScreen = bill(n)
            for (apart in 0..5) {
                var words = 0
                assertThrows(IOException::class.java) {
                    readLink { if (words++ == apart) throw IOException() else till.answer(it) }
                }
                if (n % 2 == 0) till.leave()
            }
            reads = 0
            assertEquals(onScreen, readLink(till::answer))
            assertEquals(1, reads)
        }
    }

    @Test
    fun `a new sale in the middle of a tap never mixes two links`() {
        for (at in 0..6) {
            onScreen = bill(1)
            var words = 0
            val link = readLink {
                if (words++ == at) onScreen = "$ORIGIN/pay/another-and-a-much-longer-one"
                till.answer(it)
            }
            assertEquals(if (at == 0) "$ORIGIN/pay/another-and-a-much-longer-one" else bill(1), link)
        }
    }

    @Test
    fun `without a sale on the screen there is nothing to read, and what was read before is gone`() {
        onScreen = bill(1)
        readLink(till::answer)
        onScreen = null
        assertThrows(NotATill::class.java) { readLink(till::answer) }
        assertEquals("6A82", hex(till.answer(bytes("00B0000002"))))
    }

    @Test
    fun `nothing can be written`() {
        onScreen = bill(1)
        readLink(till::answer)
        assertEquals("6D00", hex(till.answer(bytes("00D60000020000"))))
        assertEquals(bill(1), readLink(till::answer))
    }

    @Test
    fun `only a bill of ours opens`() {
        assertEquals("$ORIGIN/my/till/pay/sale_number_0001$TO", Bill.of(bill(1), ORIGIN)?.inApp)
        assertEquals("$ORIGIN/my/till/pay/sale_number_0001", Bill.of("$ORIGIN/pay/sale_number_0001", ORIGIN)?.inApp)
        for (other in listOf(
            "https://beta.intafaced.com.evil.example/pay/sale_number_0001",
            "https://beta.intafaced.com@evil.example/pay/sale_number_0001",
            "http://beta.intafaced.com/pay/sale_number_0001",
            "$ORIGIN/pay/sale_number_0001?for=somebody",
            "$ORIGIN/pay/../my/protected/out",
            "$ORIGIN/pay/short",
            "$ORIGIN/pay/sale_number_0001#to=somebody",
            "$ORIGIN/pay/sale_number_0001#mine=a.b",
            "$ORIGIN/login",
            "javascript:alert(1)",
        )) assertNull(other, Bill.of(other, ORIGIN))
    }

    @Test
    fun `a card or a broken tag is no till`() {
        for (answer in listOf("6A82", "9000", "", "00", "FFFF9000")) assertThrows(NotATill::class.java) { readLink { bytes(answer) } }
    }

    @Test
    fun `only a receipt of ours becomes a file`() {
        fun said(name: String, file: String) = "$name\n" + Base64.getEncoder().encodeToString(file.toByteArray())
        val pdf = "%PDF-1.4\nAB\n%%EOF\n"
        val kept = Receipt.of(said("receipt-0a1b2c.pdf", pdf))
        assertEquals("receipt-0a1b2c.pdf", kept?.name)
        assertEquals(pdf, kept?.pdf?.decodeToString())
        for (other in listOf(
            "",
            "receipt-0a1b2c.pdf",
            "receipt-0a1b2c.pdf\n",
            "receipt-0a1b2c.pdf\nnot base64!",
            said("receipt-0a1b2c.apk", pdf),
            said("receipt-0a1b2c.pdf.apk", pdf),
            said("../receipt-0a1b2c.pdf", pdf),
            said("holiday.pdf", pdf),
            said("receipt-0a1b2c.pdf", "PK an app"),
            said("receipt-0a1b2c.pdf", "%PDF-1.4 cut off"),
            said("receipt-0a1b2c.pdf", "%PDF-" + "A".repeat(1_000_000) + "%%EOF"),
        )) assertNull(other.take(60), Receipt.of(other))
    }
}
