/** The customer's phone. */
plugins {
    id("com.android.application")
}

android {
    namespace = "app.intafaced.pay"
    defaultConfig {
        applicationId = "app.intafaced.pay"
        testInstrumentationRunner = "app.intafaced.pay.Played"
    }
}

dependencies {
    implementation(project(":talk"))
}
