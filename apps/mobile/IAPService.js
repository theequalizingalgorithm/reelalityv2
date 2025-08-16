
import * as RNIap from 'react-native-iap'
export const COIN_PRODUCTS = ['coins_500','coins_2000','coins_4000']
export const SUB_PRODUCTS  = ['sub_weekly_7_95','sub_yearly_89_99']
let purchaseUpdateSubscription=null, purchaseErrorSubscription=null
export async function initIAP(){ await RNIap.initConnection() }
export async function getProducts(){ const coins=await RNIap.getProducts({ skus: COIN_PRODUCTS }); const subs=await RNIap.getSubscriptions({ skus: SUB_PRODUCTS }); return { coins, subs } }
export function listenPurchases(onPurchase,onError){ purchaseUpdateSubscription = RNIap.purchaseUpdatedListener(onPurchase); purchaseErrorSubscription = RNIap.purchaseErrorListener(onError) }
export function removeListeners(){ purchaseUpdateSubscription&&purchaseUpdateSubscription.remove(); purchaseErrorSubscription&&purchaseErrorSubscription.remove() }
export async function requestCoinPurchase(sku){ return RNIap.requestPurchase({ sku, andDangerouslyFinishTransactionAutomatically:false }) }
export async function requestSubscription(sku){ return RNIap.requestSubscription({ sku, andDangerouslyFinishTransactionAutomatically:false }) }
export async function finish(purchase){ try{ await RNIap.finishTransaction({ purchase, isConsumable:true }) }catch(e){ console.warn('finish error',e) } }
