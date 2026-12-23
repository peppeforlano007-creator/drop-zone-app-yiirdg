
import { loadActiveProfilePickup } from '@/utils/profile-pickup';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '@/app/integrations/supabase/client';
import DropCard from '@/components/DropCard';
import { Stack, router, useFocusEffect } from 'expo-router';
import { colors, layout } from '@/styles/commonStyles';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  TouchableOpacity,
  Animated,
  useColorScheme,
  Pressable,
  Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { IconSymbol } from '@/components/IconSymbol';
import { useRealtimeDrops } from '@/hooks/useRealtimeDrop';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useUnreadNotifications } from '@/hooks/useUnreadNotifications';
import * as Haptics from 'expo-haptics';

const LOYALTY_ONBOARDING_SEEN_KEY = 'loyalty_onboarding_seen';

interface Drop {
  id: string;
  name: string;
  current_discount: number;
  current_value: number;
  target_value: number;
  start_time: string;
  end_time: string;
  status: string;
  supplier_list_id: string;
  pickup_point_id: string;

  pickup_points: {
    name: string;
    city: string;
  };
  supplier_lists: {
    name: string;
    min_discount: number;
    max_discount: number;
    min_reservation_value: number;
    max_reservation_value: number;
    delivery_min_days: number | null;
    delivery_max_days: number | null;
    banner_url?: string | null;
  };
}

const INFO_POINTS = [
  {
    emoji: '📍',
    title: 'Solo per città selezionate',
    description: 'I drop sono attivi in città specifiche. Controlla se la tua città è disponibile.',
  },
  {
    emoji: '💰',
    title: 'Più prenotazioni = più sconto',
    description: 'Più persone prenotano, maggiore sarà lo sconto finale per tutti.',
  },
  {
    emoji: '🛍️',
    title: 'Paghi al ritiro',
    description: "Non paghi subito. Al momento del ritiro pagherai l'importo scontato dell'articolo.",
  },
];

function DropsInfoBanner() {
  const [expanded, setExpanded] = useState(false);
  const animProgress = useRef(new Animated.Value(0)).current;
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const bannerBg = isDark ? '#1C1C1E' : '#F5F5F7';
  const bannerBorder = isDark ? '#3A3A3C' : '#E0E0E0';
  const titleColor = isDark ? '#ECECEC' : '#1C1C1E';
  const descColor = isDark ? '#AEAEB2' : '#555555';

  const toggle = () => {
    console.log('[DropsInfoBanner] toggled, expanding:', !expanded);
    const toValue = expanded ? 0 : 1;
    Animated.timing(animProgress, {
      toValue,
      duration: 260,
      useNativeDriver: false,
    }).start();
    setExpanded(prev => !prev);
  };

  const chevronRotation = animProgress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });

  const panelOpacity = animProgress.interpolate({
    inputRange: [0, 0.4, 1],
    outputRange: [0, 0, 1],
  });

  const panelMaxHeight = animProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 300],
  });

  return (
    <View style={[infoBannerStyles.wrapper, { backgroundColor: bannerBg, borderColor: bannerBorder }]}>
      <TouchableOpacity
        style={infoBannerStyles.header}
        onPress={toggle}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel="Come funziona il servizio"
      >
        <Ionicons name="information-circle-outline" size={20} color={isDark ? '#AEAEB2' : '#555555'} />
        <Text style={[infoBannerStyles.headerText, { color: titleColor }]}>Come funziona il servizio?</Text>
        <Animated.View style={{ transform: [{ rotate: chevronRotation }] }}>
          <Ionicons name="chevron-down" size={18} color={isDark ? '#AEAEB2' : '#555555'} />
        </Animated.View>
      </TouchableOpacity>

      <Animated.View style={[infoBannerStyles.panel, { opacity: panelOpacity, maxHeight: panelMaxHeight }]}>
        <View style={[infoBannerStyles.divider, { backgroundColor: bannerBorder }]} />
        {INFO_POINTS.map((point, index) => (
          <View key={index} style={infoBannerStyles.infoRow}>
            <Text style={infoBannerStyles.infoEmoji}>{point.emoji}</Text>
            <View style={infoBannerStyles.infoTextBlock}>
              <Text style={[infoBannerStyles.infoTitle, { color: titleColor }]}>{point.title}</Text>
              <Text style={[infoBannerStyles.infoDesc, { color: descColor }]}>{point.description}</Text>
            </View>
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

const infoBannerStyles = StyleSheet.create({
  wrapper: {
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 20,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  headerText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    fontFamily: 'System',
  },
  panel: {
    overflow: 'hidden',
  },
  divider: {
    height: 1,
    marginHorizontal: 14,
    marginBottom: 12,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
  infoEmoji: {
    fontSize: 20,
    lineHeight: 24,
    marginTop: 1,
  },
  infoTextBlock: {
    flex: 1,
  },
  infoTitle: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: 'System',
    marginBottom: 2,
  },
  infoDesc: {
    fontSize: 12,
    lineHeight: 17,
    fontFamily: 'System',
  },
});

export default function DropsScreen() {
  const [drops, setDrops] = useState<Drop[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pickupGate, setPickupGate] = useState<'checking' | 'required' | 'ready' | 'error'>('checking');
  const requestId = useRef(0);
  const [inviteLink, setInviteLink] = useState('https://rdnstreetmarket.it');
  const { user } = useAuth();
  const unreadCount = useUnreadNotifications();

  // Show loyalty onboarding only once
  useFocusEffect(
    useCallback(() => {
      const checkLoyaltyOnboarding = async () => {
        try {
          const seen = await AsyncStorage.getItem(LOYALTY_ONBOARDING_SEEN_KEY);
          if (!seen) {
            console.log('[Drops] Loyalty onboarding not yet seen, showing for first time');
            await AsyncStorage.setItem(LOYALTY_ONBOARDING_SEEN_KEY, 'true');
            router.push('/loyalty-program');
          } else {
            console.log('[Drops] Loyalty onboarding already seen, skipping');
          }
        } catch (err) {
          console.error('[Drops] Error checking loyalty onboarding flag:', err);
        }
      };
      checkLoyaltyOnboarding();
    }, [])
  );

  const loadDrops = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setPickupGate('checking');
    setDrops([]);
    try {
      if (!user?.id) {
        setPickupGate('required');
        return;
      }
      console.log('=== LOADING DROPS ===');
      console.log('Timestamp:', new Date().toISOString());

      // Recupera il pickup_point_id dell'utente
      const userPickupPointId = await loadActiveProfilePickup(supabase, user.id);
      if (currentRequest !== requestId.current) return;
      if (!userPickupPointId) {
        setPickupGate('required');
        return;
      }

      // Fetch active and approved drops
      let query = supabase
        .from('drops')
        .select(`
          id,
          name,
          description,
          current_discount,
          current_value,
          target_value,
          start_time,
          end_time,
          status,
          announced_activation_date,
          supplier_list_id,
          created_at,
          updated_at,
          pickup_point_id,
          pickup_points (
            name,
            city
          ),
          supplier_lists (
            name,
            min_discount,
            max_discount,
            min_reservation_value,
            max_reservation_value,
            delivery_min_days,
            delivery_max_days,
            banner_url
          )
        `)
        .in('status', ['active', 'approved'])
        .or('archived.is.null,archived.eq.false')
        .order('created_at', { ascending: false });

      query = query.eq('pickup_point_id', userPickupPointId);

      console.log('[drops] loading drops for selected pickup point');
      const { data, error } = await query;

      console.log('[drops] raw statuses returned:', data?.map(d => ({ name: d.name, status: d.status })));

      if (error) throw error;
      if (currentRequest !== requestId.current) return;

      console.log('✓ Drops loaded:', data?.length || 0);
      if (data && data.length > 0) {
        console.log('Drops details:', data.map(d => ({ 
          name: d.name, 
          status: d.status, 
          list: d.supplier_lists?.name,
          end_time: d.end_time
        })));
      }

      // Filtra drop con stock disponibile
      const supplierListIds = (data || []).map(d => d.supplier_list_id);
      let filtered = data || [];
      if (supplierListIds.length > 0) {
        // Una query per lista (1 riga basta): evita il limite di 1000 righe per richiesta,
        // che escludeva liste con pochi prodotti quando il totale superava 1000.
        const uniqueListIds = Array.from(new Set(supplierListIds));
        const checks = await Promise.all(
          uniqueListIds.map(async (listId) => {
            const { data: row } = await supabase
              .from('products')
              .select('id')
              .eq('supplier_list_id', listId)
              .gt('stock', 0)
              .limit(1);
            return row && row.length > 0 ? listId : null;
          })
        );
        const listsWithStock = new Set(checks.filter(Boolean));
        filtered = (data || []).filter(d => listsWithStock.has(d.supplier_list_id));
        console.log('[drops] drops after stock filter:', filtered.length, '/', (data || []).length);
      }

      // Sort: active first, then approved
      const statusOrder: Record<string, number> = {
        active: 0,
        approved: 1,
      };

      const sorted = filtered.slice().sort((a, b) => {
        const orderA = statusOrder[a.status] ?? 50;
        const orderB = statusOrder[b.status] ?? 50;
        return orderA - orderB;
      });

      // Ultimi 3 drop terminati del punto di ritiro (con i valori raggiunti).
      // Best-effort: se fallisce, la lista attiva resta comunque visibile.
      let ended: any[] = [];
      try {
        const { data: endedData, error: endedError } = await supabase
          .from('drops')
          .select(`
            id, name, description, current_discount, current_value, target_value,
            start_time, end_time, status, supplier_list_id, created_at, updated_at,
            pickup_point_id,
            pickup_points ( name, city ),
            supplier_lists (
              name, min_discount, max_discount, min_reservation_value,
              max_reservation_value, delivery_min_days, delivery_max_days, banner_url
            )
          `)
          .eq('status', 'completed')
          .eq('pickup_point_id', userPickupPointId)
          .or('archived.is.null,archived.eq.false')
          .order('end_time', { ascending: false })
          .limit(3);
        if (endedError) throw endedError;
        ended = endedData ?? [];
      } catch (endedErr) {
        console.warn('[drops] ended drops not loaded:', endedErr);
      }

      if (currentRequest !== requestId.current) return;
      setDrops([...sorted, ...ended]);
      setPickupGate('ready');
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      setDrops([]);
      setPickupGate('error');
      console.error('❌ Exception loading drops:', error);
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [user?.id]);

  useFocusEffect(useCallback(() => {
    void loadDrops();
    return () => {
      ++requestId.current;
      setDrops([]);
      setPickupGate('checking');
    };
  }, [loadDrops]));

  const loadDropsRef = useRef<() => void>(loadDrops);
  useEffect(() => {
    loadDropsRef.current = loadDrops;
  }, [loadDrops]);

  useEffect(() => {
    // Fetch invite link
    supabase
      .from('app_settings')
      .select('setting_value')
      .eq('setting_key', 'invite_link')
      .maybeSingle()
      .then(({ data }) => {
        if (data?.setting_value) setInviteLink(data.setting_value);
      });
  }, [loadDrops]);

  // Set up real-time subscription for drops updates
  const handleDropUpdate = useCallback((updatedDrop: any) => {
    console.log('Real-time drop update in list:', updatedDrop);
    
    setDrops(prevDrops => {
      const dropIndex = prevDrops.findIndex(d => d.id === updatedDrop.id);

      // For all terminal statuses, trigger a full reload so joined data
      // (supplier_lists, pickup_points) is preserved and the drop appears
      // in the correct section (e.g. Terminati for completed).
      if (
        updatedDrop.status === 'completed' ||
        updatedDrop.status === 'expired' ||
        updatedDrop.status === 'cancelled'
      ) {
        console.log('Drop status changed to', updatedDrop.status, '- triggering full reload');
        loadDropsRef.current();
        return prevDrops;
      }

      if (dropIndex === -1) {
        // New drop - reload the list
        loadDropsRef.current();
        return prevDrops;
      }

      // Update existing drop — preserve all fields, only overwrite what the realtime payload provides
      const newDrops = [...prevDrops];
      newDrops[dropIndex] = {
        ...newDrops[dropIndex],
        ...(updatedDrop.current_discount != null && { current_discount: updatedDrop.current_discount }),
        ...(updatedDrop.current_value != null && { current_value: updatedDrop.current_value }),
        ...(updatedDrop.target_value != null && { target_value: updatedDrop.target_value }),
        ...(updatedDrop.final_discount_percentage != null && { final_discount_percentage: updatedDrop.final_discount_percentage }),
        ...(updatedDrop.status != null && { status: updatedDrop.status }),
        ...(updatedDrop.updated_at != null && { updated_at: updatedDrop.updated_at }),
      };

      return newDrops;
    });
  }, []);

  // Do NOT filter by pickupPointId — inactive/pending drops may have no pickup point yet
  // and would be missed by the realtime subscription filter.
  const { isConnected } = useRealtimeDrops({
    onUpdate: handleDropUpdate,
    enabled: true,
  });

  const handleShareApp = async () => {
    console.log('[Drops] Share app button pressed, inviteLink:', inviteLink);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await Share.share({
        message: `Scarica RDN STREET STOCK MARKET e condividi l'app con amici e parenti!\nPiù acquistiamo, più risparmiamo! 🔥\n${inviteLink}`,
      });
    } catch (err) {
      console.error('[Drops] Share error:', err);
    }
  };

  const handleRefresh = () => {
    console.log('[Drops] Pull-to-refresh triggered');
    setRefreshing(true);
    loadDrops();
  };

  const visibleDrops = drops;

  const firstEndedId = visibleDrops.find(d => d.status === 'completed')?.id;

  const renderDrop = ({ item }: { item: Drop }) => (
    <>
      {item.id === firstEndedId && (
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 8, marginBottom: 10, marginHorizontal: 4 }}>
          Drop terminati
        </Text>
      )}
      <DropCard
        drop={item}
        deliveryMinDays={item.supplier_lists?.delivery_min_days ?? null}
        deliveryMaxDays={item.supplier_lists?.delivery_max_days ?? null}
      />
    </>
  );

  const renderHeader = () => (
    <View style={styles.headerContainer}>
      <DropsInfoBanner />
    </View>
  );

  const bellCountText = unreadCount > 99 ? '99+' : String(unreadCount);

  if (!loading && pickupGate !== 'ready') {
    const checking = pickupGate === 'checking';
    const failed = pickupGate === 'error';
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.emptyContainer}>
          {checking ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="location-outline" size={56} color={colors.primary} />}
          <Text style={styles.emptyTitle}>{checking ? 'Verifica del punto di ritiro…' : failed ? 'Verifica non riuscita' : 'Scegli il punto di ritiro'}</Text>
          <Text style={styles.emptyText}>{failed ? 'Non possiamo verificare il tuo punto di ritiro. Riprova: nessun drop viene mostrato finché la verifica non è completata.' : 'Per vedere e prenotare i drop, seleziona un punto di ritiro attivo nel tuo profilo.'}</Text>
          {!checking && <TouchableOpacity accessibilityRole="button" onPress={() => failed ? void loadDrops() : router.push('/(tabs)/profile')} style={{ padding: 16 }}>
            <Text style={{ color: colors.primary, fontSize: 17, fontWeight: '700' }}>{failed ? 'Riprova' : 'Vai al profilo'}</Text>
          </TouchableOpacity>}
        </View>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <Stack.Screen options={{ headerShown: false }} />
        {/* Header custom */}
        <View style={styles.customHeader}>
          <Text style={styles.customHeaderTitle}>Drop Attivi</Text>
          <View style={styles.customHeaderRight}>
            <Pressable
              onPress={handleShareApp}
              hitSlop={8}
            >
              <IconSymbol
                ios_icon_name="square.and.arrow.up"
                android_material_icon_name="share"
                size={24}
                color={colors.text}
              />
            </Pressable>
            {user?.role !== 'pickup_point' && (
              <Pressable
                onPress={() => {
                  console.log('[Drops] My bookings icon pressed (loading state), navigating to my-bookings');
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  router.push('/my-bookings');
                }}
                hitSlop={8}
              >
                <IconSymbol
                  ios_icon_name="list.bullet.clipboard"
                  android_material_icon_name="assignment"
                  size={24}
                  color={colors.text}
                />
              </Pressable>
            )}
            <Pressable
              onPress={() => {
                console.log('[Drops] Bell icon pressed (loading state), navigating to notifications');
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                router.push('/(tabs)/notifications');
              }}
              style={{ position: 'relative' }}
              hitSlop={8}
            >
              <IconSymbol
                ios_icon_name="bell.fill"
                android_material_icon_name="notifications"
                size={24}
                color={colors.text}
              />
              {unreadCount > 0 && (
                <View style={styles.bellBadge}>
                  <Text style={styles.bellBadgeText}>{bellCountText}</Text>
                </View>
              )}
            </Pressable>
          </View>
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.loadingText}>Caricamento drops...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Header custom */}
      <View style={styles.customHeader}>
        <Text style={styles.customHeaderTitle}>Drop Attivi</Text>
        <View style={styles.customHeaderRight}>
          <Pressable
            onPress={handleShareApp}
            hitSlop={8}
          >
            <IconSymbol
              ios_icon_name="square.and.arrow.up"
              android_material_icon_name="share"
              size={24}
              color={colors.text}
            />
          </Pressable>
          {user?.role !== 'pickup_point' && (
            <Pressable
              onPress={() => {
                console.log('[Drops] My bookings icon pressed, navigating to my-bookings');
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                router.push('/my-bookings');
              }}
              hitSlop={8}
            >
              <IconSymbol
                ios_icon_name="list.bullet.clipboard"
                android_material_icon_name="assignment"
                size={24}
                color={colors.text}
              />
            </Pressable>
          )}
          <Pressable
            onPress={() => {
              console.log('[Drops] Bell icon pressed, navigating to notifications');
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push('/(tabs)/notifications');
            }}
            style={{ position: 'relative' }}
            hitSlop={8}
          >
            <IconSymbol
              ios_icon_name="bell.fill"
              android_material_icon_name="notifications"
              size={24}
              color={colors.text}
            />
            {unreadCount > 0 && (
              <View style={styles.bellBadge}>
                <Text style={styles.bellBadgeText}>{bellCountText}</Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>

      {isConnected && (
        <View style={styles.realtimeIndicator}>
          <View style={styles.realtimeDot} />
          <Text style={styles.realtimeText}>Aggiornamenti in tempo reale attivi</Text>
        </View>
      )}

      {visibleDrops.length === 0 ? (
        <View style={styles.emptyContainer}>
          <IconSymbol ios_icon_name="tray" android_material_icon_name="inbox" size={64} color={colors.textSecondary} />
          <Text style={styles.emptyTitle}>Nessun drop attivo</Text>
          <Text style={styles.emptyText}>
            Non ci sono drop disponibili al momento. Torna a controllare presto!
          </Text>
        </View>
      ) : (
        <View style={styles.listWrapper}>
          <FlatList
            data={visibleDrops}
            renderItem={renderDrop}
            keyExtractor={(item) => item.id}
            ListHeaderComponent={renderHeader}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: colors.textSecondary,
    fontFamily: 'System',
  },
  customHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.background,
  },
  customHeaderTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.text,
  },
  customHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  realtimeIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: colors.success + '20',
  },
  realtimeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
    marginRight: 8,
  },
  realtimeText: {
    fontSize: 12,
    color: colors.success,
    fontWeight: '600',
    fontFamily: 'System',
  },
  headerContainer: {
    marginBottom: 4,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: layout.contentPaddingBottom,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
    marginTop: 16,
    fontFamily: 'System',
  },
  emptyText: {
    fontSize: 16,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 24,
    fontFamily: 'System',
  },
  listWrapper: {
    flex: 1,
  },
  bellBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#FF3B30',
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  bellBadgeText: {
    color: 'white',
    fontSize: 10,
    fontWeight: '700',
  },
});
