plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.hilt.android)
    alias(libs.plugins.ksp)
}

android {
    namespace = "ke.co.nutriscore.android"
    compileSdk = 34

    defaultConfig {
        applicationId = "ke.co.nutriscore.android"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        val exchange = providers.environmentVariable("NUT_ANDROID_ORIGIN").orNull.orEmpty()
        val pin = providers.environmentVariable("NUT_ANDROID_ED25519_X").orNull.orEmpty()
        require(exchange.isEmpty() || Regex("https://[a-zA-Z0-9.-]+(:[0-9]+)?").matches(exchange))
        require(pin.isEmpty() || Regex("[A-Za-z0-9_-]{43}").matches(pin))
        buildConfigField("String", "EXCHANGE", "\"$exchange\"")
        buildConfigField("String", "DPT_PIN", "\"$pin\"")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }
    }

    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/nutriscore"))
    val releaseStore = providers.environmentVariable("NUT_ANDROID_STORE").orNull
    if (releaseStore != null) {
        signingConfigs.create("production") {
            storeFile = file(releaseStore)
            storePassword = providers.environmentVariable("NUT_ANDROID_STORE_PASSWORD").get()
            keyAlias = providers.environmentVariable("NUT_ANDROID_KEY_ALIAS").get()
            keyPassword = providers.environmentVariable("NUT_ANDROID_KEY_PASSWORD").get()
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = signingConfigs.findByName("production")
        }
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
        }
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.activity:activity-compose:1.9.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation(project(":core:model"))
    implementation(project(":core:designsystem"))
    implementation(project(":core:database"))
    implementation(project(":core:network"))
    implementation(project(":core:datastore"))

    implementation(project(":feature:cart"))
    implementation(project(":feature:search"))
    implementation(project(":feature:settings"))

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.navigation.compose)

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.startup)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
}
