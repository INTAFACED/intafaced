/** The shop's phone. */
plugins {
    id("com.android.application")
}

android {
    namespace = "app.intafaced.till"
    defaultConfig {
        applicationId = "app.intafaced.till"
        testInstrumentationRunner = "app.intafaced.till.Played"
    }
}

dependencies {
    implementation(project(":talk"))
    implementation("androidx.webkit:webkit:1.14.0")
}
