
import React, { useState, useEffect, useCallback } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, router } from 'expo-router';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  FlatList,
  Pressable,
  Alert,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Modal,
} from 'react-native';
import { supabase } from '@/app/integrations/supabase/client';
import * as Haptics from 'expo-haptics';
import { colors } from '@/styles/commonStyles';
import { IconSymbol } from '@/components/IconSymbol';
import { errorHandler, ErrorCategory, ErrorSeverity } from '@/utils/errorHandler';

interface BookingData {
  id: string;
  user_id: string;
  product_id: string;
  drop_id: string;
  original_price: number;
  authorized_amount: number;
  discount_percentage: number;
  final_price: number;
  payment_status: 'pending' | 'authorized' | 'captured' | 'failed' | 'refunded';
  status: 'active' | 'confirmed' | 'cancelled' | 'completed';
  created_at: string;
  profiles: {
    full_name: string;
    email: string;
  };
  products: {
    name: string;
    image_url: string;
  };
  drops: {
    name: string;
    status: string;
  };
  pickup_point_id?: string | null;
  pickup_point_name?: string;
  // Derived from the order item: the pickup point delivered it or sent it back
  display_status: 'active' | 'confirmed' | 'cancelled' | 'completed' | 'returned';
  picked_up_at?: string | null;
}

type PickerKind = 'drop' | 'pickup' | null;

export default function BookingsScreen() {
  const [bookings, setBookings] = useState<BookingData[]>([]);
  const [filteredBookings, setFilteredBookings] = useState<BookingData[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'confirmed' | 'cancelled' | 'completed' | 'returned'>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'authorized' | 'captured' | 'failed' | 'refunded'>('all');

  // Empty list = all. Several ids = the totals add those drops / points together.
  const [dropFilter, setDropFilter] = useState<string[]>([]);
  const [pickupFilter, setPickupFilter] = useState<string[]>([]);
  const [picker, setPicker] = useState<PickerKind>(null);

  // Options come from the bookings themselves (first appearance = most recent first).
  const dropOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    bookings.forEach(b => { if (b.drop_id && !map.has(b.drop_id)) map.set(b.drop_id, b.drops?.name || 'N/A'); });
    return Array.from(map, ([id, name]) => ({ id, name }));
  }, [bookings]);
  const pickupOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    bookings.forEach(b => { if (b.pickup_point_id && !map.has(b.pickup_point_id)) map.set(b.pickup_point_id, b.pickup_point_name || 'N/A'); });
    return Array.from(map, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [bookings]);
  const dropLabel = dropFilter.length === 0
    ? 'Tutti i drop'
    : dropFilter.length === 1
      ? dropOptions.find(o => o.id === dropFilter[0])?.name ?? 'Drop'
      : `${dropFilter.length} drop`;
  const pickupLabel = pickupFilter.length === 0
    ? 'Tutti i punti'
    : pickupFilter.length === 1
      ? pickupOptions.find(o => o.id === pickupFilter[0])?.name ?? 'Punto'
      : `${pickupFilter.length} punti`;

  const toggleFilterId = (kind: 'drop' | 'pickup', id: string) => {
    const setter = kind === 'drop' ? setDropFilter : setPickupFilter;
    if (id === 'all') { setter([]); return; }
    setter(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const filterBookings = useCallback(() => {
    let filtered = bookings;

    if (dropFilter.length > 0) {
      const ids = new Set(dropFilter);
      filtered = filtered.filter(booking => ids.has(booking.drop_id));
    }

    if (pickupFilter.length > 0) {
      const ids = new Set(pickupFilter);
      filtered = filtered.filter(booking => !!booking.pickup_point_id && ids.has(booking.pickup_point_id));
    }

    if (statusFilter !== 'all') {
      filtered = filtered.filter(booking => booking.display_status === statusFilter);
    }

    if (paymentFilter !== 'all') {
      filtered = filtered.filter(booking => booking.payment_status === paymentFilter);
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(booking =>
        booking.profiles?.full_name?.toLowerCase().includes(query) ||
        booking.profiles?.email?.toLowerCase().includes(query) ||
        booking.products?.name?.toLowerCase().includes(query) ||
        booking.drops?.name?.toLowerCase().includes(query)
      );
    }

    setFilteredBookings(filtered);
  }, [bookings, searchQuery, statusFilter, paymentFilter, dropFilter, pickupFilter]);

  useEffect(() => {
    loadBookings();
  }, []);

  useEffect(() => {
    filterBookings();
  }, [filterBookings]);

  const loadBookings = async () => {
    try {
      setLoading(true);
      
      console.log('Loading bookings...');
      
      // Load bookings first
      // Load ALL bookings, page by page (the server caps a single response).
      const bookingsData: any[] = [];
      let bookingsError: any = null;
      for (let offset = 0; ; offset += 500) {
        const { data: page, error: pageError } = await supabase
          .from('bookings')
          .select('*')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset + 499);
        if (pageError) { bookingsError = pageError; break; }
        bookingsData.push(...(page ?? []));
        if (!page || page.length < 500) break;
      }

      if (bookingsError) {
        console.error('Error loading bookings:', bookingsError);
        errorHandler.handleSupabaseError(bookingsError, { context: 'load_bookings' });
        return;
      }

      console.log('Bookings loaded:', bookingsData?.length || 0);

      if (!bookingsData || bookingsData.length === 0) {
        setBookings([]);
        return;
      }

      // Count bookings by status
      const statusCounts = bookingsData.reduce((acc, b) => {
        acc[b.status || 'unknown'] = (acc[b.status || 'unknown'] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);
      console.log('Bookings by status:', statusCounts);

      // Load related data separately
      const userIds = [...new Set(bookingsData.map(b => b.user_id))];
      const productIds = [...new Set(bookingsData.map(b => b.product_id))];
      const dropIds = [...new Set(bookingsData.map(b => b.drop_id))];

      console.log('Loading related data...');
      console.log('- Users:', userIds.length);
      console.log('- Products:', productIds.length);
      console.log('- Drops:', dropIds.length);

      // Batches keep each request URL short enough for hundreds of ids.
      const fetchInChunks = async (table: string, columns: string, column: string, ids: string[]) => {
        const rows: any[] = [];
        let error: any = null;
        for (let i = 0; i < ids.length; i += 100) {
          const { data, error: chunkError } = await supabase
            .from(table).select(columns).in(column, ids.slice(i, i + 100));
          if (chunkError) { error = chunkError; continue; }
          rows.push(...((data as any[]) ?? []));
        }
        return { data: rows, error };
      };
      const pickupIds = [...new Set(bookingsData.map(b => b.pickup_point_id).filter(Boolean))] as string[];
      const bookingIds = bookingsData.map(b => b.id);
      const [profilesResult, productsResult, dropsResult, pickupsResult, itemsResult] = await Promise.all([
        fetchInChunks('profiles', 'user_id, full_name, email', 'user_id', userIds),
        fetchInChunks('products', 'id, name, image_url', 'id', productIds),
        fetchInChunks('drops', 'id, name, status', 'id', dropIds),
        fetchInChunks('pickup_points', 'id, name', 'id', pickupIds),
        fetchInChunks('order_items', 'booking_id, picked_up_at, returned_to_sender', 'booking_id', bookingIds),
      ]);
      if (itemsResult.error) {
        console.error('Error loading order items:', itemsResult.error);
      }
      const itemsMap = new Map<string, any>(itemsResult.data?.map(i => [i.booking_id, i]) || []);
      const pickupsMap = new Map<string, any>(pickupsResult.data?.map(p => [p.id, p]) || []);

      if (profilesResult.error) {
        console.error('Error loading profiles:', profilesResult.error);
      }
      if (productsResult.error) {
        console.error('Error loading products:', productsResult.error);
      }
      if (dropsResult.error) {
        console.error('Error loading drops:', dropsResult.error);
      }

      // Create maps for quick lookup
      const profilesMap = new Map(profilesResult.data?.map(p => [p.user_id, p]) || []);
      const productsMap = new Map(productsResult.data?.map(p => [p.id, p]) || []);
      const dropsMap = new Map(dropsResult.data?.map(d => [d.id, d]) || []);

      // Enrich bookings with related data
      const enrichedBookings = bookingsData.map(booking => ({
        ...booking,
        profiles: profilesMap.get(booking.user_id) || { full_name: 'N/A', email: 'N/A' },
        products: productsMap.get(booking.product_id) || { name: 'N/A', image_url: '' },
        drops: dropsMap.get(booking.drop_id) || { name: 'N/A', status: 'unknown' },
        pickup_point_name: pickupsMap.get(booking.pickup_point_id)?.name || 'N/A',
        picked_up_at: itemsMap.get(booking.id)?.picked_up_at ?? null,
        display_status: booking.status === 'cancelled'
          ? 'cancelled'
          : itemsMap.get(booking.id)?.picked_up_at
            ? 'completed'
            : itemsMap.get(booking.id)?.returned_to_sender
              ? 'returned'
              : booking.status,
      }));

      console.log('Bookings enriched successfully');
      setBookings(enrichedBookings);
    } catch (error) {
      console.error('Error loading bookings:', error);
      errorHandler.handleError(
        'Errore imprevisto durante il caricamento delle prenotazioni',
        ErrorCategory.UNKNOWN,
        ErrorSeverity.MEDIUM,
        { context: 'load_bookings' },
        error
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    loadBookings();
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return colors.info;
      case 'confirmed':
        return colors.success;
      case 'cancelled':
        return colors.error;
      case 'completed':
        return colors.primary;
      case 'returned':
        return colors.warning;
      default:
        return colors.textSecondary;
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'active':
        return 'Attiva';
      case 'confirmed':
        return 'Confermata';
      case 'cancelled':
        return 'Annullata';
      case 'completed':
        return 'Consegnata';
      case 'returned':
        return 'Reso';
      default:
        return status;
    }
  };

  const getPaymentStatusColor = (status: string) => {
    switch (status) {
      case 'pending':
        return colors.warning;
      case 'authorized':
        return colors.info;
      case 'captured':
        return colors.success;
      case 'failed':
        return colors.error;
      case 'refunded':
        return colors.textTertiary;
      default:
        return colors.textSecondary;
    }
  };

  const getPaymentStatusLabel = (status: string) => {
    switch (status) {
      case 'pending':
        return 'In Attesa';
      case 'authorized':
        return 'Autorizzato';
      case 'captured':
        return 'Pagato';
      case 'failed':
        return 'Fallito';
      case 'refunded':
        return 'Rimborsato';
      default:
        return status;
    }
  };

  const renderBooking = (booking: BookingData) => {
    return (
      <Pressable
        key={booking.id}
        style={({ pressed }) => [
          styles.bookingCard,
          pressed && styles.bookingCardPressed,
        ]}
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          Alert.alert(
            'Dettagli Prenotazione',
            `ID: ${booking.id}\n\nCliente: ${booking.profiles?.full_name}\nEmail: ${booking.profiles?.email}\n\nProdotto: ${booking.products?.name}\nDrop: ${booking.drops?.name}\n\nStato: ${getStatusLabel(booking.display_status)}\nPagamento: ${getPaymentStatusLabel(booking.payment_status)}${booking.picked_up_at ? `\nConsegnata il: ${new Date(booking.picked_up_at).toLocaleString('it-IT')}` : ''}\n\nPrezzo Originale: €${booking.original_price.toFixed(2)}\nSconto: ${Math.floor(booking.discount_percentage)}%\nPrezzo Finale: €${booking.final_price.toFixed(2)}`
          );
        }}
      >
        <View style={styles.bookingHeader}>
          <View style={styles.bookingInfo}>
            <Text style={styles.bookingUser}>{booking.profiles?.full_name || 'N/A'}</Text>
            <Text style={styles.bookingEmail}>{booking.profiles?.email || 'N/A'}</Text>
            <Text style={styles.bookingProduct}>
              Prodotto: {booking.products?.name || 'N/A'}
            </Text>
            <Text style={styles.bookingDrop}>
              Drop: {booking.drops?.name || 'N/A'}
            </Text>
            {!!booking.pickup_point_name && (
              <Text style={styles.bookingDrop}>
                Ritiro: {booking.pickup_point_name}
              </Text>
            )}
            {!!booking.picked_up_at && (
              <Text style={[styles.bookingDrop, { color: colors.success }]}>
                Consegnata il {new Date(booking.picked_up_at).toLocaleDateString('it-IT')}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.bookingDetails}>
          <View style={styles.priceRow}>
            <View style={styles.priceItem}>
              <Text style={styles.priceLabel}>Prezzo Originale</Text>
              <Text style={styles.priceValue}>€{booking.original_price.toFixed(2)}</Text>
            </View>
            <View style={styles.priceItem}>
              <Text style={styles.priceLabel}>Sconto</Text>
              <Text style={[styles.priceValue, { color: colors.success }]}>
                {Math.floor(booking.discount_percentage)}%
              </Text>
            </View>
            <View style={styles.priceItem}>
              <Text style={styles.priceLabel}>Prezzo Finale</Text>
              <Text style={[styles.priceValue, { color: colors.primary }]}>
                €{booking.final_price.toFixed(2)}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.bookingFooter}>
          <View style={styles.badges}>
            <View style={[styles.statusBadge, { backgroundColor: getStatusColor(booking.display_status) + '20' }]}>
              <Text style={[styles.statusText, { color: getStatusColor(booking.display_status) }]}>
                {getStatusLabel(booking.display_status)}
              </Text>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: getPaymentStatusColor(booking.payment_status) + '20' }]}>
              <Text style={[styles.statusText, { color: getPaymentStatusColor(booking.payment_status) }]}>
                {getPaymentStatusLabel(booking.payment_status)}
              </Text>
            </View>
          </View>
          <Text style={styles.bookingDate}>
            {new Date(booking.created_at).toLocaleDateString('it-IT')}
          </Text>
        </View>
      </Pressable>
    );
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Caricamento prenotazioni...</Text>
      </View>
    );
  }

  // Cancelled bookings are not real value: exclude them from the money total.
  const totalValue = filteredBookings
    .filter(b => b.status !== 'cancelled')
    .reduce((sum, b) => sum + Number(b.final_price ?? 0), 0);
  const capturedValue = filteredBookings
    .filter(b => b.payment_status === 'captured')
    .reduce((sum, b) => sum + b.final_price, 0);

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Gestisci Prenotazioni',
        }}
      />
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <View style={styles.searchContainer}>
          <View style={styles.searchInputContainer}>
            <IconSymbol
              ios_icon_name="magnifyingglass"
              android_material_icon_name="search"
              size={20}
              color={colors.textTertiary}
            />
            <TextInput
              style={styles.searchInput}
              placeholder="Cerca prenotazioni..."
              placeholderTextColor={colors.textTertiary}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <Pressable onPress={() => setSearchQuery('')}>
                <IconSymbol
                  ios_icon_name="xmark.circle.fill"
                  android_material_icon_name="cancel"
                  size={20}
                  color={colors.textTertiary}
                />
              </Pressable>
            )}
          </View>
        </View>

        <View style={styles.filterContainer}>
          <ScrollView 
            horizontal 
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScrollContent}
          >
            <Text style={styles.filterLabel}>Stato:</Text>
            {[
              { key: 'all', label: 'Tutti' },
              { key: 'confirmed', label: 'Confermate' },
              { key: 'completed', label: 'Completate' },
              { key: 'returned', label: 'Resi' },
              { key: 'cancelled', label: 'Annullate' },
            ].map((item) => (
              <Pressable
                key={item.key}
                style={({ pressed }) => [
                  styles.filterButton,
                  statusFilter === item.key && styles.filterButtonActive,
                  pressed && styles.filterButtonPressed,
                ]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setStatusFilter(item.key as any);
                }}
              >
                <Text
                  style={[
                    styles.filterButtonText,
                    statusFilter === item.key && styles.filterButtonTextActive,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View style={styles.dropdownRow}>
          {([
            { kind: 'drop' as const, label: dropLabel, active: dropFilter.length > 0, icon: 'bolt.fill', mat: 'flash-on' },
            { kind: 'pickup' as const, label: pickupLabel, active: pickupFilter.length > 0, icon: 'mappin.circle.fill', mat: 'location-on' },
          ]).map(d => (
            <Pressable
              key={d.kind}
              testID={`bookings-filter-${d.kind}`}
              style={[styles.dropdownButton, d.active && styles.dropdownButtonActive]}
              onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setPicker(d.kind); }}
            >
              <IconSymbol
                ios_icon_name={d.icon}
                android_material_icon_name={d.mat}
                size={16}
                color={d.active ? '#fff' : colors.textSecondary}
              />
              <Text numberOfLines={1} style={[styles.dropdownText, d.active && styles.filterButtonTextActive]}>
                {d.label}
              </Text>
              <IconSymbol
                ios_icon_name="chevron.down"
                android_material_icon_name="keyboard-arrow-down"
                size={14}
                color={d.active ? '#fff' : colors.textSecondary}
              />
            </Pressable>
          ))}
        </View>

        <Modal visible={picker !== null} transparent animationType="fade" onRequestClose={() => setPicker(null)}>
          <Pressable style={styles.modalBackdrop} onPress={() => setPicker(null)}>
            <Pressable style={styles.modalSheet} onPress={() => {}}>
              <Text style={styles.modalTitle}>{picker === 'drop' ? 'Filtra per drop' : 'Filtra per punto di ritiro'}</Text>
              <Text style={styles.modalHint}>Puoi sceglierne più di uno: i totali li sommano.</Text>
              <FlatList
                data={[{ id: 'all', name: picker === 'drop' ? 'Tutti i drop' : 'Tutti i punti di ritiro' }, ...(picker === 'drop' ? dropOptions : pickupOptions)]}
                keyExtractor={(o) => o.id}
                renderItem={({ item }) => {
                  const current = picker === 'drop' ? dropFilter : pickupFilter;
                  const selected = item.id === 'all' ? current.length === 0 : current.includes(item.id);
                  return (
                    <Pressable
                      testID={`bookings-filter-option-${item.id}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: selected }}
                      style={[styles.modalOption, selected && styles.modalOptionSelected]}
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        if (picker) toggleFilterId(picker, item.id);
                      }}
                    >
                      <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                        {selected && (
                          <IconSymbol ios_icon_name="checkmark" android_material_icon_name="check" size={14} color="#fff" />
                        )}
                      </View>
                      <Text style={[styles.modalOptionText, selected && { color: colors.primary, fontWeight: '700' }]} numberOfLines={2}>
                        {item.name}
                      </Text>
                    </Pressable>
                  );
                }}
              />
              <Pressable
                testID="bookings-filter-done"
                style={({ pressed }) => [styles.modalDone, pressed && { opacity: 0.8 }]}
                onPress={() => setPicker(null)}
              >
                <Text style={styles.modalDoneText}>
                  {(() => {
                    const n = (picker === 'drop' ? dropFilter : pickupFilter).length;
                    return n === 0 ? 'Mostra tutti' : `Mostra ${n} selezionat${n === 1 ? 'o' : 'i'}`;
                  })()}
                </Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>

        <FlatList
          style={styles.container}
          contentContainerStyle={styles.contentContainer}
          data={filteredBookings}
          keyExtractor={(b) => b.id}
          renderItem={({ item }) => renderBooking(item)}
          initialNumToRender={12}
          windowSize={7}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
            />
          }
          ListHeaderComponent={
          <View style={styles.summaryCard}>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryLabel}>Totale Prenotazioni</Text>
              <Text style={styles.summaryValue}>{filteredBookings.length}</Text>
            </View>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryLabel}>Valore Totale</Text>
              <Text style={styles.summaryValue}>€{totalValue.toFixed(2)}</Text>
            </View>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryLabel}>Valore Pagato</Text>
              <Text style={[styles.summaryValue, { color: colors.success }]}>
                €{capturedValue.toFixed(2)}
              </Text>
            </View>
          </View>
          }
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <IconSymbol
                ios_icon_name="cart"
                android_material_icon_name="shopping-cart"
                size={64}
                color={colors.textTertiary}
              />
              <Text style={styles.emptyTitle}>Nessuna prenotazione trovata</Text>
              <Text style={styles.emptyText}>
                {bookings.length === 0 
                  ? 'Non ci sono ancora prenotazioni nel sistema'
                  : 'Prova a modificare i filtri di ricerca'}
              </Text>
            </View>
          }
        />
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 40,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 14,
    color: colors.textSecondary,
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  searchInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: colors.text,
  },
  filterContainer: {
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  filterScrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
    alignItems: 'center',
  },
  filterLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    marginRight: 4,
  },
  filterButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterButtonActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterButtonPressed: {
    opacity: 0.7,
  },
  filterButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  filterButtonTextActive: {
    color: '#fff',
  },
  dropdownRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  dropdownButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dropdownButtonActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  dropdownText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    padding: 24,
  },
  modalSheet: {
    maxHeight: '70%',
    backgroundColor: colors.background,
    borderRadius: 16,
    padding: 16,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 8,
  },
  modalHint: {
    fontSize: 13,
    color: colors.textSecondary,
    marginBottom: 8,
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  modalDone: {
    marginTop: 12,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  modalDoneText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  modalOptionSelected: {
    backgroundColor: colors.card,
  },
  modalOptionText: {
    fontSize: 15,
    color: colors.text,
  },
  summaryCard: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  summaryItem: {
    flex: 1,
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 11,
    color: colors.textTertiary,
    marginBottom: 4,
    textAlign: 'center',
  },
  summaryValue: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  bookingCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  bookingCardPressed: {
    opacity: 0.7,
    transform: [{ scale: 0.98 }],
  },
  bookingHeader: {
    marginBottom: 12,
  },
  bookingInfo: {
    gap: 4,
  },
  bookingUser: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  bookingEmail: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  bookingProduct: {
    fontSize: 14,
    color: colors.text,
    marginTop: 4,
  },
  bookingDrop: {
    fontSize: 13,
    color: colors.textTertiary,
  },
  bookingDetails: {
    paddingVertical: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
    marginBottom: 12,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  priceItem: {
    alignItems: 'center',
  },
  priceLabel: {
    fontSize: 11,
    color: colors.textTertiary,
    marginBottom: 4,
  },
  priceValue: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  bookingFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  badges: {
    flexDirection: 'row',
    gap: 8,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusText: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  bookingDate: {
    fontSize: 12,
    color: colors.textTertiary,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    marginTop: 16,
    marginBottom: 8,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
