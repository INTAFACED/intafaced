import com.android.build.api.dsl.ApplicationExtension
import com.android.build.api.variant.ApplicationAndroidComponentsExtension

plugins {
    id("com.android.application") version "9.5.3" apply false
    id("org.jetbrains.kotlin.jvm") version "2.4.21" apply false
}

subprojects {
    plugins.withId("com.android.application") {
        // One build of each app: the file that is tried is the file that somebody installs.
        extensions.configure<ApplicationAndroidComponentsExtension> {
            beforeVariants(selector().withBuildType("debug")) { it.enable = false }
        }
        extensions.configure<ApplicationExtension> {
            compileSdk = 36
            testBuildType = "release"
            defaultConfig {
                minSdk = 29
                targetSdk = 36
                versionCode = (System.getenv("TAP_VERSION") ?: "1").toInt()
                versionName = "0.$versionCode"
                buildConfigField("String", "ORIGIN", "\"https://${rootProject.extra["host"]}\"")
                manifestPlaceholders["host"] = rootProject.extra["host"] as String
            }
            buildFeatures.buildConfig = true
            compileOptions {
                sourceCompatibility = JavaVersion.VERSION_17
                targetCompatibility = JavaVersion.VERSION_17
            }
            // A key that the building machine makes for itself and throws away. It says nothing about who built it.
            val keys = System.getenv("TAP_KEYS")?.let(::file)
            if (keys != null) {
                val throwaway = signingConfigs.create("throwaway") {
                    val word = keys.resolve("word").readText().trim()
                    storeFile = keys.resolve("tap.p12")
                    storePassword = word
                    keyAlias = "tap"
                    keyPassword = word
                }
                buildTypes.getByName("release").signingConfig = throwaway
            }
        }
    }
}
extra["host"] = "beta.intafaced.com"
