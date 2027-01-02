package app.intafaced.tap

/**
 * One sale at a till, by its link. The price and the shop aren't in the tap: whoever pays reads them from INTAFACED. Behind the # the till's own page may
 * have written the seller's address, and the page that pays compares it with what our server says.
 */
class Bill private constructor(private val origin: String, val code: String, private val to: String) {
    /** What the till shows as a code to scan and gives to a phone that is held to it. Any phone can open it. */
    val link get() = "$origin/pay/$code$to"

    /** The same sale in the app, where somebody who is signed in pays it. */
    val inApp get() = "$origin/my/till/pay/$code$to"

    companion object {
        private val OURS = Regex("([A-Za-z0-9_-]{12,40})(#to=0x[0-9a-fA-F]{40})?")

        /** Null for everything that isn't exactly a bill of ours: another site, another page, or anything else hung onto the link. */
        fun of(link: String, origin: String): Bill? {
            val rest = link.removePrefix("$origin/pay/")
            val (code, to) = OURS.matchEntire(rest).takeIf { rest != link }?.destructured ?: return null
            return Bill(origin, code, to)
        }
    }
}
