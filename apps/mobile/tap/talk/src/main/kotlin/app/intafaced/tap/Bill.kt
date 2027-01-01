package app.intafaced.tap

/** One sale at a till, by the code of its link. The price and the shop aren't in the tap: whoever pays reads them from INTAFACED. */
class Bill private constructor(private val origin: String, val code: String) {
    /** What the till shows as a code to scan and gives to a phone that is held to it. Any phone can open it. */
    val link get() = "$origin/pay/$code"

    /** The same sale in the app, where somebody who is signed in pays it. */
    val inApp get() = "$origin/my/till/pay/$code"

    companion object {
        private val CODE = Regex("[A-Za-z0-9_-]{12,40}")

        /** Null for everything that isn't exactly a bill of ours: another site, another page, or anything hung onto the link. */
        fun of(link: String, origin: String): Bill? {
            val code = link.removePrefix("$origin/pay/")
            return if (code != link && CODE.matches(code)) Bill(origin, code) else null
        }
    }
}
