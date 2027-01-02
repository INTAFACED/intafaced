/** What the two phones say to each other. No Android in it, so it runs on any computer. */
plugins {
    id("org.jetbrains.kotlin.jvm")
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin.compilerOptions {
    jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    allWarningsAsErrors.set(true)
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

tasks.test { testLogging { events("passed", "failed") } }
