
import React, { useState, useEffect, useCallback, useRef } from 'react';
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
  Image,
} from 'react-native';
import { supabase } from '@/app/integrations/supabase/client';
import * as Haptics from 'expo-haptics';
import { colors } from '@/styles/commonStyles';
import { IconSymbol } from '@/components/IconSymbol';
import { errorHandler, ErrorCategory, ErrorSeverity } from '@/utils/errorHandler';
import { Picker } from '@react-native-picker/picker';

interface ProductData {
  id: string;
  name: string;
  description: string;
  image_url: string;
  original_price: number;
  condition: string;
  category: string;
  stock: number;
  status: string;
  created_at: string;
  supplier_lists: {
    id: string;
    name: string;
  } | null;
  supplier_profile?: {
    full_name: string;
  } | null;
}

interface SupplierList {
  id: string;
  name: string;
}

type StatusKey = 'all' | 'active' | 'inactive' | 'sold_out';
type StatusCounts = Record<StatusKey, number>;

const PAGE_SIZE = 100;
const EMPTY_COUNTS: StatusCounts = { all: 0, active: 0, inactive: 0, sold_out: 0 };

// Characters that would break PostgREST's or() filter syntax are dropped from the search text.
function cleanSearch(text: string): string {
  return text.trim().replace(/[,()%*\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

export default function ProductsScreen() {
  const [products, setProducts] = useState<ProductData[]>([]);
  const [supplierLists, setSupplierLists] = useState<SupplierList[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusKey>('all');
  const [supplierListFilter, setSupplierListFilter] = useState<string>('all');
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [matchCount, setMatchCount] = useState(0);
  const [statusCounts, setStatusCounts] = useState<StatusCounts>(EMPTY_COUNTS);
  const [grandTotal, setGrandTotal] = useState(0);
  const requestId = useRef(0);

  // Search runs on the server once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(cleanSearch(searchQuery)), 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadSupplierLists = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('supplier_lists')
        .select('id, name')
        .order('name', { ascending: true });

      if (error) {
        console.error('Error loading supplier lists:', error);
        return;
      }

      setSupplierLists(data || []);
    } catch (error) {
      console.error('Error loading supplier lists:', error);
    }
  }, []);

  // Applies the list and search filters (not the status) to a products query.
  const applyBaseFilters = useCallback((query: any) => {
    let q = query;
    if (supplierListFilter !== 'all') {
      q = q.eq('supplier_list_id', supplierListFilter);
    }
    if (debouncedSearch) {
      const term = `%${debouncedSearch}%`;
      q = q.or(`name.ilike.${term},category.ilike.${term},brand.ilike.${term},sku.ilike.${term}`);
    }
    return q;
  }, [supplierListFilter, debouncedSearch]);

  const loadCounts = useCallback(async (id: number) => {
    try {
      const countFor = async (status: StatusKey) => {
        let q = applyBaseFilters(supabase.from('products').select('id', { count: 'exact', head: true }));
        if (status !== 'all') q = q.eq('status', status);
        const { count } = await q;
        return count ?? 0;
      };
      const totalQuery = supabase.from('products').select('id', { count: 'exact', head: true });
      const [all, active, inactive, soldOut, total] = await Promise.all([
        countFor('all'),
        countFor('active'),
        countFor('inactive'),
        countFor('sold_out'),
        totalQuery.then(({ count }) => count ?? 0),
      ]);
      if (id !== requestId.current) return;
      setStatusCounts({ all, active, inactive, sold_out: soldOut });
      setGrandTotal(total);
    } catch (error) {
      console.error('Error loading product counts:', error);
    }
  }, [applyBaseFilters]);

  const loadProducts = useCallback(async (pageNum: number, append: boolean, id: number) => {
    try {
      if (append) setLoadingMore(true);

      const from = pageNum * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      let query = applyBaseFilters(
        supabase
          .from('products')
          .select(`
            *,
            supplier_lists (
              id,
              name
            )
          `, { count: 'exact' })
      );
      if (statusFilter !== 'all') query = query.eq('status', statusFilter);

      const { data: productsData, error: productsError, count } = await query
        .order('created_at', { ascending: false })
        .range(from, to);

      if (id !== requestId.current) return;

      if (productsError) {
        console.error('Error loading products:', productsError);
        errorHandler.handleSupabaseError(productsError, { context: 'load_products' });
        return;
      }

      const rows: ProductData[] = productsData || [];
      const total = count ?? 0;
      setMatchCount(total);
      setHasMore(from + rows.length < total);
      setPage(pageNum);

      // Supplier names come from profiles, fetched separately.
      let enriched = rows;
      const supplierIds = [...new Set(rows.map((p: any) => p.supplier_id).filter(Boolean))];
      if (supplierIds.length > 0) {
        const { data: profilesData, error: profilesError } = await supabase
          .from('profiles')
          .select('user_id, full_name')
          .in('user_id', supplierIds);
        if (id !== requestId.current) return;
        if (!profilesError && profilesData) {
          const profilesMap = new Map(profilesData.map((p: any) => [p.user_id, p]));
          enriched = rows.map((product: any) => ({
            ...product,
            supplier_profile: product.supplier_id ? profilesMap.get(product.supplier_id) : null,
          }));
        }
      }

      setProducts(prev => (append ? [...prev, ...enriched] : enriched));
    } catch (error) {
      console.error('Error loading products:', error);
      errorHandler.handleError(
        'Errore imprevisto durante il caricamento dei prodotti',
        ErrorCategory.UNKNOWN,
        ErrorSeverity.MEDIUM,
        { context: 'load_products' },
        error
      );
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, [applyBaseFilters, statusFilter]);

  useEffect(() => {
    loadSupplierLists();
  }, [loadSupplierLists]);

  // Any filter change starts again from the first page.
  useEffect(() => {
    const id = ++requestId.current;
    setLoadingMore(false);
    loadProducts(0, false, id);
  }, [loadProducts]);

  useEffect(() => {
    loadCounts(requestId.current);
  }, [loadCounts]);

  const handleRefresh = () => {
    setRefreshing(true);
    const id = ++requestId.current;
    loadProducts(0, false, id);
    loadCounts(id);
  };

  const handleLoadMore = () => {
    if (!loadingMore && hasMore && !loading) {
      loadProducts(page + 1, true, requestId.current);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return colors.success;
      case 'inactive':
        return colors.textTertiary;
      case 'sold_out':
        return colors.error;
      default:
        return colors.textSecondary;
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'active':
        return 'Attivo';
      case 'inactive':
        return 'Inattivo';
      case 'sold_out':
        return 'Esaurito';
      default:
        return status;
    }
  };

  const getConditionColor = (_condition: string) => '#FF9800';

  const formatCount = (n: number) => n.toLocaleString('it-IT');
  const filtersActive = statusFilter !== 'all' || supplierListFilter !== 'all' || !!debouncedSearch;

  const renderProduct = ({ item: product }: { item: ProductData }) => (
    <Pressable
      style={({ pressed }) => [
        styles.productCard,
        pressed && styles.productCardPressed,
      ]}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        router.push({
          pathname: '/admin/edit-product',
          params: { productId: product.id },
        });
      }}
    >
      <Image
        source={{ uri: product.image_url }}
        style={styles.productImage}
        resizeMode="cover"
      />
      <View style={styles.productInfo}>
        <View style={styles.productHeader}>
          <Text style={styles.productName} numberOfLines={2}>
            {product.name}
          </Text>
          <View style={styles.badges}>
            <View style={[styles.statusBadge, { backgroundColor: getStatusColor(product.status) + '20' }]}>
              <Text style={[styles.statusText, { color: getStatusColor(product.status) }]}>
                {getStatusLabel(product.status)}
              </Text>
            </View>
            <View style={[styles.conditionBadge, { backgroundColor: getConditionColor(product.condition) + '20' }]}>
              <Text style={[styles.conditionText, { color: getConditionColor(product.condition) }]}>
                {product.condition}
              </Text>
            </View>
          </View>
        </View>

        <Text style={styles.productSupplier}>
          Fornitore: {product.supplier_profile?.full_name || 'N/A'}
        </Text>
        <Text style={styles.productList}>
          Lista: {product.supplier_lists?.name || 'N/A'}
        </Text>
        {product.category && (
          <Text style={styles.productCategory}>
            Categoria: {product.category}
          </Text>
        )}

        <View style={styles.productFooter}>
          <View style={styles.priceContainer}>
            <Text style={styles.productPrice}>€{Number(product.original_price ?? 0).toFixed(2)}</Text>
            <Text style={styles.productStock}>Stock: {product.stock}</Text>
          </View>
        </View>
      </View>
    </Pressable>
  );

  const listFooter = (
    <>
      {loadingMore && (
        <View style={styles.loadingMoreContainer}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={styles.loadingMoreText}>Caricamento...</Text>
        </View>
      )}
      {hasMore && !loadingMore && (
        <Pressable
          testID="admin-products-load-more"
          style={({ pressed }) => [styles.loadMoreButton, pressed && styles.filterButtonPressed]}
          onPress={handleLoadMore}
        >
          <Text style={styles.loadMoreButtonText}>
            Carica altri ({formatCount(products.length)} di {formatCount(matchCount)})
          </Text>
        </Pressable>
      )}
      {!hasMore && products.length > 0 && (
        <View style={styles.endMessageContainer}>
          <IconSymbol
            ios_icon_name="checkmark.circle.fill"
            android_material_icon_name="check-circle"
            size={24}
            color={colors.success}
          />
          <Text style={styles.endMessageText}>
            Tutti i {formatCount(matchCount)} prodotti sono stati caricati
          </Text>
        </View>
      )}
    </>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Gestisci Prodotti',
        }}
      />
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        {/* Search Bar */}
        <View style={styles.searchContainer}>
          <View style={styles.searchInputContainer}>
            <IconSymbol
              ios_icon_name="magnifyingglass"
              android_material_icon_name="search"
              size={20}
              color={colors.textTertiary}
            />
            <TextInput
              testID="admin-products-search"
              style={styles.searchInput}
              placeholder="Cerca per nome, categoria, marca, SKU..."
              placeholderTextColor={colors.textTertiary}
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
            />
            {searchQuery.length > 0 && (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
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

        {/* Supplier List Filter */}
        <View style={styles.supplierFilterContainer}>
          <Text style={styles.filterLabel}>Lista Fornitore:</Text>
          <View style={styles.pickerContainer}>
            <Picker
              selectedValue={supplierListFilter}
              onValueChange={(value) => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setSupplierListFilter(value);
              }}
              style={styles.picker}
            >
              <Picker.Item label="Tutte le liste" value="all" />
              {supplierLists.map((list) => (
                <Picker.Item key={list.id} label={list.name} value={list.id} />
              ))}
            </Picker>
          </View>
        </View>

        {/* Status Filter */}
        <View style={styles.filterContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScrollContent}
          >
            {([
              { key: 'all', label: 'Tutti' },
              { key: 'active', label: 'Attivi' },
              { key: 'inactive', label: 'Inattivi' },
              { key: 'sold_out', label: 'Esauriti' },
            ] as { key: StatusKey; label: string }[]).map((item) => (
              <Pressable
                key={item.key}
                testID={`admin-products-status-${item.key}`}
                style={({ pressed }) => [
                  styles.filterButton,
                  statusFilter === item.key && styles.filterButtonActive,
                  pressed && styles.filterButtonPressed,
                ]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setStatusFilter(item.key);
                }}
              >
                <Text
                  style={[
                    styles.filterButtonText,
                    statusFilter === item.key && styles.filterButtonTextActive,
                  ]}
                >
                  {item.label} ({formatCount(statusCounts[item.key])})
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.loadingText}>Caricamento prodotti...</Text>
          </View>
        ) : (
          <FlatList
            testID="admin-products-list"
            style={styles.container}
            contentContainerStyle={styles.contentContainer}
            data={products}
            keyExtractor={(item) => item.id}
            renderItem={renderProduct}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.5}
            initialNumToRender={12}
            windowSize={9}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
                tintColor={colors.primary}
              />
            }
            ListHeaderComponent={
              <View style={styles.statsRow}>
                <Text style={styles.statsText} testID="admin-products-stats">
                  {filtersActive
                    ? `Trovati: ${formatCount(matchCount)} su ${formatCount(grandTotal)} totali · caricati ${formatCount(products.length)}`
                    : `Prodotti: ${formatCount(grandTotal)} totali · caricati ${formatCount(products.length)}`}
                </Text>
              </View>
            }
            ListFooterComponent={products.length > 0 ? listFooter : null}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <IconSymbol
                  ios_icon_name="cube.box"
                  android_material_icon_name="inventory"
                  size={64}
                  color={colors.textTertiary}
                />
                <Text style={styles.emptyTitle}>Nessun prodotto trovato</Text>
                <Text style={styles.emptyText}>
                  {filtersActive
                    ? 'Prova a modificare i filtri di ricerca'
                    : 'Non ci sono ancora prodotti nel sistema. I fornitori possono importare prodotti dalla loro dashboard.'}
                </Text>
              </View>
            }
          />
        )}
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  loadMoreButton: {
    marginTop: 8,
    marginBottom: 8,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  loadMoreButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.primary,
  },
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
  supplierFilterContainer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  filterLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
    marginBottom: 8,
  },
  pickerContainer: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  picker: {
    height: 50,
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
  statsRow: {
    marginBottom: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statsText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  loadMoreText: {
    fontSize: 11,
    color: colors.textTertiary,
    fontStyle: 'italic',
  },
  productCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  productCardPressed: {
    opacity: 0.7,
    transform: [{ scale: 0.98 }],
  },
  productImage: {
    width: '100%',
    height: 200,
    backgroundColor: colors.backgroundSecondary,
  },
  productInfo: {
    padding: 16,
  },
  productHeader: {
    marginBottom: 8,
  },
  productName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 8,
  },
  badges: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  conditionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  conditionText: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  productSupplier: {
    fontSize: 13,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  productList: {
    fontSize: 13,
    color: colors.textTertiary,
    marginBottom: 2,
  },
  productCategory: {
    fontSize: 12,
    color: colors.textTertiary,
    marginBottom: 8,
  },
  productFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  priceContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  productPrice: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
  },
  productStock: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  loadingMoreContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
    gap: 8,
  },
  loadingMoreText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  endMessageContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
    gap: 8,
  },
  endMessageText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.success,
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
    paddingHorizontal: 32,
  },
});
