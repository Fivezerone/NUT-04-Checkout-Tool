package ke.co.nutriscore.android

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import dagger.hilt.android.AndroidEntryPoint
import ke.co.nutriscore.core.designsystem.theme.NutriScoreTheme
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val text = if (intent.action == Intent.ACTION_SEND)
            intent.getStringExtra(Intent.EXTRA_TEXT)?.take(100).orEmpty() else ""
        setContent {
            NutriScoreTheme {
                Surface(Modifier.fillMaxSize()) { Shopper(text) }
            }
        }
    }

    @Composable
    private fun Shopper(initialQuery: String) {
        val sw = resources.configuration.locales[0].language == "sw"
        fun label(en: String, kis: String) = if (sw) kis else en
        val scope = rememberCoroutineScope()
        val vault = remember { BasketVault(applicationContext) }
        var query by remember { mutableStateOf(initialQuery) }
        var store by remember { mutableStateOf("naivas") }
        var catalogue by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
        var basket by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }
        var status by remember { mutableStateOf("") }
        var cart by remember { mutableStateOf(false) }
        var showLink by remember { mutableStateOf(false) }
        var code by remember { mutableStateOf("") }
        var receipt by remember { mutableStateOf("") }
        var lease by remember { mutableStateOf<JSONObject?>(null) }
        var pending by remember { mutableStateOf(false) }
        val scanner = rememberLauncherForActivityResult(ScanContract()) { result ->
            result.contents?.let { query = it.take(100); cart = false }
        }
        fun save(next: Map<String, Int>) {
            if (runCatching { vault.write(next) }.isSuccess) basket = next
            else status = label("Could not save basket", "Kikapu hakikuhifadhiwa")
        }
        LaunchedEffect(Unit) {
            basket = vault.read()
            catalogue = withContext(Dispatchers.IO) {
                runCatching {
                    val data = assets.open("catalogue.json").bufferedReader().use { JSONArray(it.readText()) }
                    List(data.length()) { data.getJSONObject(it) }
                }.getOrDefault(emptyList())
            }
            if (catalogue.isEmpty()) status = label("Catalogue unavailable", "Orodha haipatikani")
        }
        LaunchedEffect(lease) {
            val end = lease?.optLong("lease_until") ?: return@LaunchedEffect
            delay((end * 1000 - System.currentTimeMillis()).coerceAtLeast(0))
            lease = null
        }
        fun id(p: JSONObject) = p.getString("retailer") + "/" + p.getString("product_id")
        val results = remember(query, store, cart, basket, catalogue) {
            catalogue.asSequence().filter { p ->
                if (cart) basket.containsKey(id(p)) else p.getString("retailer") == store &&
                    (p.getString("normalized_name").contains(query.trim(), true) ||
                    p.optString("gtin") == query || p.getString("product_id") == query)
            }.take(if (cart) Int.MAX_VALUE else 50).toList()
        }
        LazyColumn(modifier = Modifier.fillMaxSize().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                Text("NutriScore", style = MaterialTheme.typography.headlineMedium)
                Row {
                    TextButton(onClick = { cart = false }) { Text(label("Search", "Tafuta")) }
                    TextButton(onClick = { cart = true }) { Text(label("Basket", "Kikapu") + " (" + basket.values.sum() + ")") }
                    TextButton(onClick = { showLink = !showLink }) { Text(label("Privacy", "Faragha")) }
                }
                if (status.isNotEmpty()) Text(status)
            }
            if (showLink) item {
                Text(label("Shopping stays on this device. Linking needs an active care receipt.",
                    "Ununuzi unabaki kwenye kifaa hiki. Unganisha kwa idhini ya huduma."))
                OutlinedTextField(code, { code = it }, label = { Text(label("Single-use code", "Msimbo wa mara moja")) })
                OutlinedTextField(receipt, { receipt = it }, label = { Text(label("Care receipt", "Risiti ya idhini")) })
                Button(enabled = !pending && code.isNotBlank() && receipt.isNotBlank(), onClick = {
                    val selected = store
                    val link = code
                    val ref = receipt
                    code = ""; receipt = ""; pending = true
                    scope.launch {
                        lease = withContext(Dispatchers.IO) { runCatching { pairDevice(selected, link, ref) }.getOrNull() }
                        pending = false
                        status = if (lease == null) label("Link unavailable", "Kiungo hakipatikani") else ""
                    }
                }) { Text(label("Link", "Unganisha")) }
                TextButton(enabled = !pending, onClick = {
                    lease = null; code = ""; receipt = ""; vault.clear(); basket = emptyMap(); status = ""
                }) { Text(label("Disconnect and erase basket", "Tenganisha na ufute kikapu")) }
            }
            if (!cart) item {
                Row {
                    listOf("naivas", "carrefour", "quickmart").forEach { name ->
                        FilterChip(selected = name == store, enabled = !pending, onClick = {
                            store = name; lease = null
                        }, label = { Text(name.replaceFirstChar { it.uppercase() }) })
                    }
                }
                OutlinedTextField(query, { query = it.take(100) }, label = { Text(label("Name or barcode", "Jina au msimbo")) })
                TextButton(onClick = { scanner.launch(ScanOptions().setBeepEnabled(false)) }) {
                    Text(label("Scan barcode", "Changanua msimbo"))
                }
            }
            if (lease != null) item { Text(label("Care plan linked temporarily", "Mpango umeunganishwa kwa muda")) }
            if (results.isEmpty()) item { Text(label("No products to show", "Hakuna bidhaa")) }
            items(results, key = { id(it) }) { product ->
                val key = id(product)
                val count = basket[key] ?: 0
                val price = product.optDouble("current_price_kes")
                val fresh = runCatching { Instant.parse(product.getString("expires_at")).isAfter(Instant.now()) }.getOrDefault(false)
                val grade = product.getString("nutriscore_grade")
                val advice = lease?.takeIf { it.getString("aud") == "android:" + product.getString("retailer") &&
                    it.getLong("lease_until") > Instant.now().epochSecond }?.optJSONObject("bounds")
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Text(product.getString("product_name"), style = MaterialTheme.typography.titleMedium)
                        Text(if (grade == "UNKNOWN") label("Insufficient data", "Taarifa hazitoshi") else "Nutri-Score $grade")
                        Text(if (fresh && price > 0) "KES $price" else label("Price unavailable", "Bei haipatikani"))
                        if (product.optBoolean("verified_solid") && advice != null) {
                            for (field in listOf("sodium_mg", "sugars_g", "sat_fat_g", "potassium_mg")) {
                                if (product.optDouble(field) > advice.optDouble(field + "_per_100g_max")) {
                                    Text(field.replace('_', ' ') + label(" above plan", " juu ya lengo"))
                                }
                            }
                        }
                        Row {
                            TextButton(onClick = { save(basket + (key to count + 1)) }) { Text(label("Add", "Ongeza") + " ($count)") }
                            if (count > 0) TextButton(onClick = {
                                save(if (count == 1) basket - key else basket + (key to count - 1))
                            }) { Text(label("Remove", "Ondoa")) }
                        }
                    }
                }
            }
            if (cart && basket.isNotEmpty()) item {
                Button(onClick = {
                    vault.complete(basket)
                    basket = emptyMap()
                    status = label("Purchase recorded locally", "Ununuzi umehifadhiwa")
                }) { Text(label("I bought these items", "Nimenunua bidhaa hizi")) }
            }
        }
    }
}
