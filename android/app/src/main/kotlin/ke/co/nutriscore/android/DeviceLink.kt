package ke.co.nutriscore.android

import android.util.Base64
import org.json.JSONObject
import java.security.*
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import javax.net.ssl.HttpsURLConnection
import java.net.URL

private const val FLAGS = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, FLAGS)
private fun decode(s: String) = Base64.decode(s, FLAGS)
private fun part(obj: JSONObject) = encode(obj.toString().toByteArray())

internal fun pairDevice(store: String, code: String, ref: String): JSONObject {
    require(BuildConfig.DPT_PIN.isNotBlank() && BuildConfig.EXCHANGE.startsWith("https://"))
    val endpoint = BuildConfig.EXCHANGE + "/bff/edge/profile-token"
    val keys = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    val x = encode(keys.public.encoded.takeLast(32).toByteArray())
    val jwk = JSONObject().put("crv","Ed25519").put("kty","OKP").put("x",x)
    val thumb = encode(MessageDigest.getInstance("SHA-256").digest(jwk.toString().toByteArray()))
    val header = JSONObject().put("alg","EdDSA").put("jwk",jwk).put("typ","dpop+jwt")
    val body = JSONObject().put("htu", endpoint).put("htm","POST")
        .put("iat", System.currentTimeMillis()/1000).put("jti", UUID.randomUUID().toString())
    val unsigned = part(header) + "." + part(body)
    val proof = Signature.getInstance("Ed25519").run {
        initSign(keys.private); update(unsigned.toByteArray()); unsigned + "." + encode(sign())
    }
    val conn = URL(endpoint).openConnection() as HttpsURLConnection
    val response = try {
        conn.requestMethod = "POST"
        conn.instanceFollowRedirects = false
        conn.connectTimeout = 5000
        conn.readTimeout = 5000
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json")
        conn.setRequestProperty("DPoP", proof)
        conn.outputStream.use { it.write(JSONObject().put("link_code",code).put("c1_consent_ref",ref)
            .put("surface","android").put("retailer_id",store).toString().toByteArray()) }
        require(conn.responseCode == 200)
        conn.inputStream.bufferedReader().use { JSONObject(it.readText()) }
    } finally { conn.disconnect() }
    val parts = response.getString("token").split('.')
    require(parts.size == 3)
    val jwtHeader = JSONObject(String(decode(parts[0])))
    require(jwtHeader.getString("alg") == "EdDSA" && jwtHeader.getString("typ") == "ns-profile+jwt")
    val publicKey = KeyFactory.getInstance("Ed25519").generatePublic(
        X509EncodedKeySpec(decode("MCowBQYDK2VwAyEA") + decode(BuildConfig.DPT_PIN)))
    require(Signature.getInstance("Ed25519").run {
        initVerify(publicKey); update((parts[0] + "." + parts[1]).toByteArray()); verify(decode(parts[2]))
    })
    val claims = JSONObject(String(decode(parts[1])))
    val now = System.currentTimeMillis()/1000
    val issued = claims.getLong("iat")
    val expires = claims.getLong("exp")
    val lease = claims.getLong("lease_until")
    require(claims.getString("schema") == "Dietary_Profile_Token/2" && claims.getString("aud") == "android:$store")
    require(claims.getString("iss") == "https://exchange.nutriscore.co.ke" && claims.isNull("c2"))
    require(claims.getJSONObject("cnf").getString("jkt") == thumb && claims.getLong("nbf") <= now)
    require(issued <= now && expires <= issued + 900 && lease <= issued + 300 && lease > now && lease <= expires)
    val revoked = response.getJSONArray("revoked_jtis")
    require((0 until revoked.length()).none { revoked.getString(it) == claims.getString("jti") })
    return claims
}
