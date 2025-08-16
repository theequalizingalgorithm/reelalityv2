
import React, { useState } from 'react'
import { View, Text, Button, TextInput, FlatList, TouchableOpacity, Alert } from 'react-native'
import Shop from './Shop'
const API = process.env.EXPO_PUBLIC_API_BASE_URL || 'http://localhost:4000'

export default function App(){
  const [view, setView] = React.useState('login')
  const [email, setEmail] = useState('test@example.com')
  const [password, setPassword] = useState('test123')
  const [token, setToken] = useState(null)
  const [series, setSeries] = useState([])
  const login = async()=>{
    const r = await fetch(API+'/auth/login',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ email, password }) })
    const j = await r.json(); if(!r.ok) return Alert.alert('Login failed'); setToken(j.token)
    const s = await fetch(API+'/series').then(r=>r.json()); setSeries(s); setView('catalog')
  }
  if (!token || view==='login') return (
    <View style={{ flex:1, padding:16, gap:8, justifyContent:'center' }}>
      <Text style={{ fontSize:24, fontWeight:'bold' }}>Reelality</Text>
      <TextInput value={email} onChangeText={setEmail} placeholder="Email" style={{ borderWidth:1, padding:8 }} />
      <TextInput value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry style={{ borderWidth:1, padding:8 }} />
      <Button title="Sign in" onPress={login} />
    </View>
  )
  if (view==='shop') return <Shop token={token} onBack={()=>setView('catalog')} />
  return (
    <View style={{ flex:1, paddingTop:48 }}>
      <Text style={{ fontSize:22, fontWeight:'bold', margin:12 }}>Catalog</Text>
      <Button title="Open Shop" onPress={()=>setView('shop')} />
      <FlatList data={series} keyExtractor={(i)=>i.id} renderItem={({item})=>(
        <TouchableOpacity onPress={()=>Alert.alert(item.title, item.description)}>
          <View style={{ padding:12, borderBottomWidth:1 }}>
            <Text style={{ fontSize:16, fontWeight:'600' }}>{item.title} — {item.origin}</Text>
            <Text numberOfLines={2}>{item.description}</Text>
          </View>
        </TouchableOpacity>
      )}/>
    </View>
  )
}
