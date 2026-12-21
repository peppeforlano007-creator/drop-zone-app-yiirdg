// Blocks the app with an "Aggiorna l'app" screen when the installed version is older
// than the minimum the admin set in app_settings (min_app_version_ios / _android).
// Empty minimum = off. Any error = the app opens normally (fail open).
import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '@/app/integrations/supabase/client';

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

const DEFAULT_STORE = {
  ios: 'https://apps.apple.com/it/app/rdn-street-stock-market/id6759460130',
  android: 'https://play.google.com/store/apps/details?id=com.giuseppeforlano.dropzone',
};

export default function UpdateGate() {
  const [storeUrl, setStoreUrl] = useState<string | null>(null);
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : null;

  const check = useCallback(async () => {
    if (!platform || __DEV__) return;
    try {
      const installed = Constants.expoConfig?.version ?? '';
      if (!installed) return;
      const { data, error } = await supabase
        .from('app_settings')
        .select('setting_key, setting_value')
        .in('setting_key', [`min_app_version_${platform}`, `store_url_${platform}`]);
      if (error || !data) return;
      const map = new Map(data.map((r: any) => [r.setting_key, String(r.setting_value ?? '').trim()]));
      const min = map.get(`min_app_version_${platform}`) ?? '';
      if (!/^\d+(\.\d+)*$/.test(min)) { setStoreUrl(null); return; }
      setStoreUrl(compareVersions(installed, min) < 0 ? (map.get(`store_url_${platform}`) || DEFAULT_STORE[platform]) : null);
    } catch {
      // fail open
    }
  }, [platform]);

  useEffect(() => {
    check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => sub.remove();
  }, [check]);

  if (!storeUrl) return null;
  return (
    <View style={styles.overlay}>
      <Ionicons name="cloud-download-outline" size={64} color="#FFFFFF" />
      <Text style={styles.title}>Aggiorna l'app</Text>
      <Text style={styles.body}>
        È disponibile una nuova versione di RDN STREET STOCK MARKET. Per continuare a prenotare devi aggiornarla: ci vuole un minuto.
      </Text>
      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [styles.button, pressed && { opacity: 0.8 }]}
        onPress={() => Linking.openURL(storeUrl).catch(() => {})}
      >
        <Text style={styles.buttonText}>Aggiorna ora</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  title: { color: '#FFFFFF', fontSize: 26, fontWeight: '800', marginTop: 20, textAlign: 'center' },
  body: { color: '#CCCCCC', fontSize: 16, lineHeight: 22, marginTop: 12, textAlign: 'center' },
  button: {
    marginTop: 28, backgroundColor: '#FFFFFF', borderRadius: 14,
    paddingVertical: 16, paddingHorizontal: 40, minHeight: 52, justifyContent: 'center',
  },
  buttonText: { color: '#111111', fontSize: 17, fontWeight: '700' },
});
