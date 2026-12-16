plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.sika.caisse"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.sika.caisse"
        minSdk = 22          // Sunmi T1 / V1 and newer
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "DEFAULT_SERVER", "\"${project.findProperty("sika.server") ?: "https://sika-suite.netlify.app"}\"")
    }

    buildFeatures { buildConfig = true }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Signed with the debug key unless a release key is configured: fine for installing on the venue's tills.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    // Sunmi built-in printer (AIDL service woyou.aidlservice.jiuiv5), cash drawer included.
    implementation("com.sunmi:printerlibrary:1.0.15")
}
