
import React from 'react'
import { View, Text, Button, FlatList, Alert, ActivityIndicator } from 'react-native'
import * as RNIap from 'react-native-iap'
import { initIAP, getProducts, listenPurchases, removeListeners, requestCoinPurchase, requestSubscription, finish, SUB_PRODUCTS } from './IAPService'
const API = process.env.EXPO_PUBLIC_API_BASE_URL || 'http://localhost:4000'

export default function Shop({ token, contextSeriesId, onBack }){
  const [loading, setLoading] = React.useState(true)
  const [coins, setCoins] = React.useState([])
  const [subs, setSubs] = React.useState([])
  const [verifying, setVerifying] = React.useState(false)

  React.useEffect(()=>{
    (async()=>{
      try{ await initIAP(); const { coins, subs } = await getProducts(); setCoins(coins||[]); setSubs(subs||[]) }
      catch(e){ Alert.alert('IAP init failed', String(e?.message||e)) }
      finally{ setLoading(false) }
    })()
    listenPurchases(async (purchase)=>{
      try{
        setVerifying(true)
        const payload = buildVerifyPayload(purchase, contextSeriesId)
        const r = await fetch(API+'/iap/verify',{ method:'POST', headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+token }, body: JSON.stringify(payload) })
        const j = await r.json(); if(!r.ok) throw new Error(j?.error||'verify_failed'); Alert.alert('Verified', JSON.stringify(j)); await finish(purchase)
      }catch(e){ Alert.alert('Verification error', String(e?.message||e)) }
      finally{ setVerifying(false) }
    }, (err)=>{ Alert.alert('Purchase error', String(err?.message||err)) })
    return ()=> removeListeners()
  }, [])

  function buildVerifyPayload(purchase, seriesId){
    const sku = purchase?.productId
    const isSub = SUB_PRODUCTS.includes(sku)
    if (purchase?.transactionId) return { platform:'apple', transactionId: purchase.transactionId, productId: sku, isSubscription: isSub, seriesId }
    return { platform:'google', purchaseToken: purchase?.purchaseToken, productId: sku, isSubscription: isSub, seriesId }
  }

  if (loading) return <View style={{flex:1,justifyContent:'center',alignItems:'center'}}><ActivityIndicator/></View>

  return (
    <View style={{ flex:1, padding:16 }}>
      <Text style={{ fontSize:22, fontWeight:'bold', marginBottom:8 }}>Shop</Text>
      {verifying && <Text>Verifying purchase…</Text>}

      <Text style={{ marginTop:8, fontWeight:'600' }}>Coins</Text>
      <FlatList data={coins} keyExtractor={(i)=>i.productId} renderItem={({item})=>(
        <View style={{ padding:8, borderBottomWidth:1, borderColor:'#eee' }}>
          <Text style={{ fontWeight:'600' }}>{item.title || item.productId}</Text>
          <Text>{item.description}</Text>
          <Text>{item.localizedPrice || item.price}</Text>
          <Button title="Buy" onPress={()=>requestCoinPurchase(item.productId)} />
        </View>
      )}/>

      <Text style={{ marginTop:16, fontWeight:'600' }}>Subscriptions</Text>
      <FlatList data={subs} keyExtractor={(i)=>i.productId} renderItem={({item})=>(
        <View style={{ padding:8, borderBottomWidth:1, borderColor:'#eee' }}>
          <Text style={{ fontWeight:'600' }}>{item.title || item.productId}</Text>
          <Text>{item.description}</Text>
          <Text>{item.localizedPrice || item.price}</Text>
          <Button title="Subscribe" onPress={()=>requestSubscription(item.productId)} />
        </View>
      )}/>

      <View style={{ height:8 }} />
      <Button title="Restore Purchases" onPress={async()=>{
        try{
          const items = await RNIap.getAvailablePurchases()
          const payload = items.map(it=>({
            platform: it.transactionId ? 'apple':'google',
            transactionId: it.transactionId,
            purchaseToken: it.purchaseToken,
            productId: it.productId,
            isSubscription: (it.productId||'').startsWith('sub_')
          }))
          const r = await fetch(API+'/iap/restore', { method:'POST', headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+token }, body: JSON.stringify({ items: payload }) })
          const j = await r.json(); if(!r.ok) throw new Error(j?.error||'restore_failed')
          Alert.alert('Restore complete', JSON.stringify(j))
        }catch(e){ Alert.alert('Restore error', String(e?.message||e)) }
      }} />

      <View style={{ height:12 }} />
      <Button title="Back" onPress={onBack} />
    </View>
  )
}
