package ke.co.nutriscore.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

internal class BasketVault(context: Context) {
    private val prefs = context.getSharedPreferences("basket-v2", Context.MODE_PRIVATE)
    private val alias = "basket-v2"
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun key(): SecretKey = store().getKey(alias, null) as? SecretKey ?:
        KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    private fun seal(items: Map<String, Int>): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        return Base64.encodeToString(cipher.iv + cipher.doFinal(JSONObject(items).toString().toByteArray()), Base64.NO_WRAP)
    }
    fun read(): Map<String, Int> {
        val now = System.currentTimeMillis()
        val cutoff = now - 90L * 86400000
        val expired = prefs.all.keys.filter { it.startsWith("order:") && it.substringAfter(':').toLong() !in cutoff..now }
        prefs.edit().apply { expired.forEach { remove(it) } }.apply()
        if (prefs.getLong("start", 0) !in cutoff..now) {
            prefs.edit().remove("cart").remove("start").apply()
            return emptyMap()
        }
        val encoded = prefs.getString("cart", null) ?: return emptyMap()
        return runCatching {
            val data = Base64.decode(encoded, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12)))
            val json = JSONObject(String(cipher.doFinal(data.copyOfRange(12, data.size))))
            json.keys().asSequence().associateWith { json.getInt(it) }
        }.getOrElse { clear(); emptyMap() }
    }
    fun write(items: Map<String, Int>) {
        val editor = prefs.edit()
        if (!prefs.contains("start")) editor.putLong("start", System.currentTimeMillis())
        editor.putString("cart", seal(items)).apply()
    }
    fun complete(items: Map<String, Int>) {
        prefs.edit().putString("order:" + System.currentTimeMillis(), seal(items)).remove("cart").remove("start").apply()
    }
    fun clear() {
        prefs.edit().clear().apply()
        store().deleteEntry(alias)
    }
}
