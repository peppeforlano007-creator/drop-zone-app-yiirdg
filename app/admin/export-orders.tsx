
// @refresh
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { pickupExportStatus } from '@/utils/pickup-rules';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, router } from 'expo-router';
import { colors } from '@/styles/commonStyles';
import { IconSymbol } from '@/components/IconSymbol';
import * as Haptics from 'expo-haptics';
import { supabase } from '@/app/integrations/supabase/client';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { utils, write } from 'xlsx';

interface DropData {
  id: string;
  name: string;
  status: string;
  updated_at: string | null;
  completed_at: string | null;
  supplier_list_id: string;
  pickup_point_id: string;
  current_discount: number;
  final_discount_percentage?: number | null;
}

interface SupplierListData {
  name: string;
  supplier_id: string;
}

interface ProfileData {
  full_name: string;
  email: string;
}

interface PickupPointData {
  name: string;
  city: string;
}

interface OrderData {
  customer_number: number | null;
  paid_by_card: boolean;
  payment_label: string;
  product_name: string;
  product_id: string;
  lot?: string | null;
  sku?: string;
  description?: string;
  image_url?: string;
  additional_images?: string;
  condition?: string;
  category?: string;
  brand?: string;
  selected_size?: string;
  selected_color?: string;
  original_price: number;
  quantity: number;
  unit_price: number;
  final_price: number;
  drop_discount_pct: number;
  loyalty_discount_pct: number;
  net_price: number;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  customer_pickup_point: string;
  booking_id: string;
  booking_pickup_point: string;
  drop_pickup_point: string;
  pickup_check: string;
}

export default function ExportOrdersScreen() {
  const [completedDrops, setCompletedDrops] = useState<DropData[]>([]);
  const [supplierLists, setSupplierLists] = useState<Map<string, SupplierListData>>(new Map());
  const [profiles, setProfiles] = useState<Map<string, ProfileData>>(new Map());
  const [pickupPoints, setPickupPoints] = useState<Map<string, PickupPointData>>(new Map());
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportingStock, setExportingStock] = useState<string | null>(null);

  const loadCompletedDrops = useCallback(async () => {
    try {
      setLoading(true);
      
      // Load completed drops - try with completed_at first, fallback to updated_at
      const { data: dropsData, error: dropsError } = await supabase
        .from('drops')
        .select('id, name, status, updated_at, completed_at, supplier_list_id, pickup_point_id, current_discount, final_discount_percentage')
        .eq('status', 'completed')
        .order('completed_at', { ascending: false, nullsFirst: false })
        .limit(50);

      if (dropsError) {
        console.error('Error loading completed drops:', dropsError);
        
        // If error is about completed_at not existing, try without it
        if (dropsError.message?.includes('completed_at') || dropsError.code === 'PGRST200') {
          console.log('Retrying without completed_at field...');
          const { data: retryData, error: retryError } = await supabase
            .from('drops')
            .select('id, name, status, updated_at, supplier_list_id, pickup_point_id, current_discount, final_discount_percentage')
            .eq('status', 'completed')
            .order('updated_at', { ascending: false })
            .limit(50);
          
          if (retryError) {
            Alert.alert('Errore', `Impossibile caricare i drop completati: ${retryError.message}`);
            return;
          }
          
          // Add null completed_at to match interface
          const dataWithCompletedAt = retryData?.map(d => ({ ...d, completed_at: null })) || [];
          await processDropsData(dataWithCompletedAt);
          return;
        }
        
        Alert.alert('Errore', `Impossibile caricare i drop completati: ${dropsError.message}`);
        return;
      }

      await processDropsData(dropsData || []);
    } catch (error) {
      console.error('Error in loadCompletedDrops:', error);
      Alert.alert('Errore', 'Si è verificato un errore durante il caricamento');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCompletedDrops();
  }, [loadCompletedDrops]);

  const processDropsData = async (dropsData: DropData[]) => {
    if (!dropsData || dropsData.length === 0) {
      console.log('No completed drops found');
      setCompletedDrops([]);
      return;
    }

    console.log('Completed drops loaded:', dropsData.length);

    // Get unique IDs for batch loading
    const supplierListIds = [...new Set(dropsData.map(d => d.supplier_list_id))];
    const pickupPointIds = [...new Set(dropsData.map(d => d.pickup_point_id))];

    // Load supplier lists
    const { data: listsData, error: listsError } = await supabase
      .from('supplier_lists')
      .select('id, name, supplier_id')
      .in('id', supplierListIds);

    if (listsError) {
      console.error('Error loading supplier lists:', listsError);
    }

    // Get supplier IDs and load profiles
    const supplierIds = listsData?.map(l => l.supplier_id) || [];
    const { data: profilesData, error: profilesError } = await supabase
      .from('profiles')
      .select('user_id, full_name, email')
      .in('user_id', supplierIds);

    if (profilesError) {
      console.error('Error loading profiles:', profilesError);
    }

    // Load pickup points
    const { data: pointsData, error: pointsError } = await supabase
      .from('pickup_points')
      .select('id, name, city')
      .in('id', pickupPointIds);

    if (pointsError) {
      console.error('Error loading pickup points:', pointsError);
    }

    // Create maps for quick lookup
    const listsMap = new Map<string, SupplierListData>();
    listsData?.forEach(list => {
      listsMap.set(list.id, {
        name: list.name,
        supplier_id: list.supplier_id,
      });
    });

    const profilesMap = new Map<string, ProfileData>();
    profilesData?.forEach(profile => {
      profilesMap.set(profile.user_id, {
        full_name: profile.full_name || 'N/A',
        email: profile.email || 'N/A',
      });
    });

    const pointsMap = new Map<string, PickupPointData>();
    pointsData?.forEach(point => {
      pointsMap.set(point.id, {
        name: point.name,
        city: point.city,
      });
    });

    setCompletedDrops(dropsData);
    setSupplierLists(listsMap);
    setProfiles(profilesMap);
    setPickupPoints(pointsMap);
  };

  const exportDropOrders = async (drop: DropData) => {
    try {
      setExporting(drop.id);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      console.log('Exporting orders for drop:', drop.id);

      // Get all bookings for this drop with status 'confirmed' or 'completed'
      console.log('[ExportOrders] Loading bookings for drop:', drop.id);
      // Paged: the server returns at most 1000 rows per request.
      const bookings: any[] = [];
      let bookingsError: { message: string } | null = null;
      for (let from = 0; ; from += 1000) {
        const { data: page, error } = await supabase
          .from('bookings')
          .select('id, product_id, original_price, final_price, user_id, selected_size, selected_color, discount_percentage, loyalty_discount, pickup_point_id, payment_method, payment_status')
          .eq('drop_id', drop.id)
          .in('status', ['confirmed', 'completed'])
          .order('created_at')
          .order('id')
          .range(from, from + 999);
        if (error) { bookingsError = error; break; }
        bookings.push(...(page ?? []));
        if (!page || page.length < 1000) break;
      }

      // Bookings still waiting for confirmation: the export would be incomplete.
      const { count: unconfirmedCount } = await supabase
        .from('bookings')
        .select('id', { count: 'exact', head: true })
        .eq('drop_id', drop.id)
        .eq('status', 'active');

      if (bookingsError) {
        console.error('Error loading bookings:', bookingsError);
        Alert.alert('Errore', `Impossibile caricare le prenotazioni: ${bookingsError.message}`);
        return;
      }

      if (!bookings || bookings.length === 0) {
        Alert.alert('Nessun Ordine', 'Non ci sono ordini confermati per questo drop');
        return;
      }

      console.log('Bookings loaded:', bookings.length);

      // Get product details
      const productIds = [...new Set(bookings.map(b => b.product_id))];
      console.log('[ExportOrders] Loading product details for', productIds.length, 'products');
      // In groups, so the request URL stays short on large drops.
      const productsData: any[] = [];
      for (let i = 0; i < productIds.length; i += 150) {
        const { data: chunk, error: productsError } = await supabase
          .from('products')
          .select('id, name, lot, available_sizes, available_colors, sku, description, image_url, additional_images, original_price, condition, category, brand')
          .in('id', productIds.slice(i, i + 150));
        if (productsError) console.error('Error loading products:', productsError);
        productsData.push(...(chunk ?? []));
      }

      // Get user details
      const userIds = [...new Set(bookings.map(b => b.user_id))];
      console.log('[ExportOrders] Loading profiles for', userIds.length, 'users');
      const usersData: any[] = [];
      let usersError: { message: string; code?: string } | null = null;
      for (let i = 0; i < userIds.length; i += 150) {
        const { data: chunk, error } = await supabase
          .from('profiles')
          .select('user_id, full_name, phone, email, pickup_point_id')
          .in('user_id', userIds.slice(i, i + 150));
        if (error) usersError = error;
        usersData.push(...(chunk ?? []));
      }

      if (usersError) {
        console.error('[ExportOrders] Error loading user profiles:', usersError.message, usersError.code);
        console.warn('[ExportOrders] Profile data may be missing due to RLS. Apply migration: supabase/migrations/20240104000001_admin_rls_profiles_pickup_points.sql');
      } else {
        console.log('[ExportOrders] Profiles loaded:', usersData?.length, 'records');
      }

      // Load pickup points for users
      const userPickupPointIds = [...new Set([
        ...(usersData || []).map(u => u.pickup_point_id),
        ...bookings.map((b: { pickup_point_id: string | null }) => b.pickup_point_id),
        drop.pickup_point_id,
      ].filter((id): id is string => Boolean(id)))];
      let pickupPointsMap = new Map<string, string>();
      if (userPickupPointIds.length > 0) {
        console.log('[ExportOrders] Loading pickup points for users:', userPickupPointIds.length);
        const { data: userPickupPointsData, error: userPickupPointsError } = await supabase
          .from('pickup_points')
          .select('id, name')
          .in('id', userPickupPointIds);
        if (userPickupPointsError) throw userPickupPointsError;
        userPickupPointsData?.forEach(pp => pickupPointsMap.set(pp.id, pp.name));
      }

      // Fixed customer number (per drop + pickup point), stored on the order items.
      const customerNumberMap = new Map<string, number>();
      const bookingIds = bookings.map((b: any) => b.id as string);
      for (let i = 0; i < bookingIds.length; i += 150) {
        const { data: chunk, error } = await supabase
          .from('order_items')
          .select('booking_id, customer_number')
          .in('booking_id', bookingIds.slice(i, i + 150));
        if (error) console.warn('[ExportOrders] Error loading customer numbers:', error.message);
        (chunk ?? []).forEach((row: any) => {
          if (row.booking_id && row.customer_number != null) customerNumberMap.set(row.booking_id, row.customer_number);
        });
      }

      // Create maps
      const productsMap = new Map(productsData?.map(p => [p.id, p]) || []);
      const usersMap = new Map(usersData?.map(u => [u.user_id, u]) || []);

      // Build flat array — one row per booking
      const ordersArray: OrderData[] = bookings.map((booking: any) => {
        const product = productsMap.get(booking.product_id);
        const user = usersMap.get(booking.user_id);
        const pickupPointName = user?.pickup_point_id ? pickupPointsMap.get(user.pickup_point_id) || 'N/A' : 'N/A';
        const qty = 1;

        const loyaltyPct = Number(booking.loyalty_discount ?? 0);
        const grossPrice = Number(booking.original_price);
        const netPrice = Number(booking.final_price);

        console.log('[export-orders] dropDiscountPct source', { drop_id: drop.id, final_discount_percentage: drop.final_discount_percentage, booking_discount_percentage: booking.discount_percentage });
        const dropDiscountPct = Number(drop.final_discount_percentage ?? booking.discount_percentage ?? 0);

        const paidByCard = booking.payment_method === 'card';
        return {
          customer_number: customerNumberMap.get(booking.id) ?? null,
          paid_by_card: paidByCard,
          payment_label: paidByCard ? (booking.payment_status === 'captured' ? 'Carta (pagato)' : 'Carta') : 'Al ritiro',
          product_id: booking.product_id,
          product_name: product?.name || 'Prodotto Sconosciuto',
          lot: product?.lot || null,
          sku: product?.sku || '',
          description: product?.description || '',
          image_url: product?.image_url || '',
          additional_images: Array.isArray(product?.additional_images) ? product.additional_images.join(', ') : (product?.additional_images || ''),
          condition: product?.condition || '',
          category: product?.category || '',
          brand: product?.brand || '',
          quantity: qty,
          selected_size: booking.selected_size || 'N/A',
          selected_color: booking.selected_color || 'N/A',
          original_price: Number(booking.original_price ?? booking.final_price),
          unit_price: booking.final_price,
          final_price: booking.final_price * qty,
          drop_discount_pct: dropDiscountPct,
          loyalty_discount_pct: loyaltyPct,
          net_price: netPrice,
          customer_name: user?.full_name || 'N/A',
          customer_phone: user?.phone || 'N/A',
          customer_email: user?.email || 'N/A',
          customer_pickup_point: pickupPointName,
          booking_id: booking.id,
          booking_pickup_point: booking.pickup_point_id ? pickupPointsMap.get(booking.pickup_point_id) || `Punto non leggibile (${booking.pickup_point_id})` : 'NON REGISTRATO — DA VERIFICARE',
          drop_pickup_point: pickupPointsMap.get(drop.pickup_point_id) || 'NON DISPONIBILE',
          pickup_check: pickupExportStatus(booking.pickup_point_id, drop.pickup_point_id),
        };
      });

      // Group rows by pickup point, then by customer number, so each box's items are together.
      ordersArray.sort((a, b) =>
        a.booking_pickup_point.localeCompare(b.booking_pickup_point) ||
        (a.customer_number ?? Number.MAX_SAFE_INTEGER) - (b.customer_number ?? Number.MAX_SAFE_INTEGER)
      );

      console.log('[ExportOrders] Built orders array with', ordersArray.length, 'rows');

      // Create Excel workbook
      const worksheet = utils.json_to_sheet(
        ordersArray.map((order, index) => ({
          'N° Cliente': order.customer_number ?? '',
          '#': index + 1,
          'SKU': order.sku,
          'Lotto': order.lot || 'N/A',
          'Nome Prodotto': order.product_name,
          'Descrizione': order.description,
          'Immagine URL': order.image_url,
          'Immagini Aggiuntive': order.additional_images,
          'Prezzo Originale': `€${Number(order.original_price).toFixed(2)}`,
          'Taglia': order.selected_size,
          'Colore': order.selected_color,
          'Condizione': order.condition,
          'Categoria': order.category,
          'Brand': order.brand,
          'Quantità': order.quantity,
          'Prezzo Unitario': `€${Number(order.unit_price).toFixed(2)}`,
          'Totale Riga': `€${Number(order.final_price).toFixed(2)}`,
          'Prezzo Lordo': `€${Number(order.original_price).toFixed(2)}`,
          'Sconto Drop %': `${Number(order.drop_discount_pct).toFixed(2)}%`,
          'Sconto Fedeltà %': `${Number(order.loyalty_discount_pct).toFixed(1)}%`,
          'Prezzo Netto al Ritiro': `€${Number(order.net_price).toFixed(2)}`,
          'Metodo di Pagamento': order.payment_label,
          'Da Incassare al Ritiro': `€${(order.paid_by_card ? 0 : Number(order.net_price)).toFixed(2)}`,
          'Cliente': order.customer_name,
          'Telefono': order.customer_phone,
          'Email': order.customer_email,
          'ID Prenotazione': order.booking_id,
          'Punto di Ritiro Prenotazione': order.booking_pickup_point,
          'Punto di Ritiro Drop': order.drop_pickup_point,
          'Verifica Punto di Ritiro': order.pickup_check,
          'Punto Preferito Attuale Cliente (non destinazione ordine)': order.customer_pickup_point,
        }))
      );

      const workbook = utils.book_new();
      utils.book_append_sheet(workbook, worksheet, 'Ordini');

      // Add summary sheet
      const totalValue = ordersArray.reduce((sum, order) => sum + Number(order.original_price), 0);
      const totalNetValue = ordersArray.reduce((sum, order) => sum + order.net_price, 0);
      const totalItems = ordersArray.reduce((sum, order) => sum + order.quantity, 0);
      const cardNetValue = ordersArray.filter(o => o.paid_by_card).reduce((sum, order) => sum + order.net_price, 0);
      const cardItems = ordersArray.filter(o => o.paid_by_card).reduce((sum, order) => sum + order.quantity, 0);

      const supplierList = supplierLists.get(drop.supplier_list_id);
      const supplierProfile = supplierList ? profiles.get(supplierList.supplier_id) : null;
      const pickupPoint = pickupPoints.get(drop.pickup_point_id);

      // Use completed_at if available, otherwise use updated_at
      const completionDate = drop.completed_at || drop.updated_at;

      const pendingCount = unconfirmedCount ?? 0;
      const summaryData = [
        ...(pendingCount > 0
          ? [{ 'Campo': '⚠️ ATTENZIONE', 'Valore': `${pendingCount} prenotazioni non ancora confermate: questo file è incompleto. Riesporta tra qualche minuto.` }]
          : []),
        { 'Campo': 'Drop', 'Valore': drop.name },
        { 'Campo': 'Fornitore', 'Valore': supplierProfile?.full_name || 'N/A' },
        { 'Campo': 'Email Fornitore', 'Valore': supplierProfile?.email || 'N/A' },
        { 'Campo': 'Punto di Ritiro', 'Valore': pickupPoint ? `${pickupPoint.name} - ${pickupPoint.city}` : 'N/A' },
        { 'Campo': 'Sconto Finale', 'Valore': `${Math.floor(drop.current_discount)}%` },
        { 'Campo': 'Data Completamento', 'Valore': completionDate ? new Date(completionDate).toLocaleDateString('it-IT') : 'N/A' },
        { 'Campo': 'Totale Articoli', 'Valore': totalItems.toString() },
        { 'Campo': 'Prenotazioni con punto da verificare', 'Valore': ordersArray.filter(order => order.pickup_check !== 'OK').length.toString() },
        { 'Campo': 'Nota punti di ritiro', 'Valore': 'La destinazione è quella della prenotazione. La preferenza attuale del cliente non modifica gli ordini precedenti. Nessuna destinazione mancante è stata ricostruita automaticamente.' },
        { 'Campo': 'Prenotazioni non ancora confermate', 'Valore': pendingCount.toString() },
        { 'Campo': 'Valore Totale (lordo, prezzi originali)', 'Valore': `€${totalValue.toFixed(2)}` },
        { 'Campo': 'Valore Netto Totale al Ritiro', 'Valore': `€${totalNetValue.toFixed(2)}` },
        { 'Campo': 'Di cui pagato con carta', 'Valore': `€${cardNetValue.toFixed(2)} (${cardItems} articoli)` },
        { 'Campo': 'Di cui da incassare al ritiro', 'Valore': `€${(totalNetValue - cardNetValue).toFixed(2)} (${totalItems - cardItems} articoli)` },
      ];

      const summarySheet = utils.json_to_sheet(summaryData);
      utils.book_append_sheet(workbook, summarySheet, 'Riepilogo');

      // Write to file
      const wbout = write(workbook, { type: 'base64', bookType: 'xlsx' });
      const fileName = `ordini_${drop.name.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.xlsx`;
      const fileUri = `${FileSystem.documentDirectory}${fileName}`;

      await FileSystem.writeAsStringAsync(fileUri, wbout, {
        encoding: FileSystem.EncodingType.Base64,
      });

      console.log('File created:', fileUri);

      // Share the file
      if (Platform.OS === 'web') {
        // For web, trigger download
        const link = document.createElement('a');
        link.href = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${wbout}`;
        link.download = fileName;
        link.click();
        
        Alert.alert('Successo', 'File scaricato con successo!');
      } else {
        // For mobile, use sharing
        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(fileUri, {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            dialogTitle: 'Esporta Ordini',
            UTI: 'com.microsoft.excel.xlsx',
          });
        } else {
          Alert.alert('Successo', `File salvato in: ${fileUri}`);
        }
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      console.error('Error exporting orders:', error);
      Alert.alert('Errore', 'Impossibile esportare gli ordini');
    } finally {
      setExporting(null);
    }
  };

  const exportUpdatedStock = async (drop: DropData) => {
    try {
      setExportingStock(drop.id);
      console.log('[ExportOrders] exportUpdatedStock pressed for drop:', drop.id, drop.name);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      // 1. Carica tutti i prodotti della lista fornitore
      console.log('[ExportOrders] Loading products for supplier_list_id:', drop.supplier_list_id);
      // Il server restituisce al massimo 1000 righe per richiesta: leggi tutto a pagine.
      const fetchAllPages = async (build: (from: number, to: number) => any) => {
        const all: any[] = [];
        const PAGE = 1000;
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await build(from, from + PAGE - 1);
          if (error) return { data: null as any[] | null, error };
          all.push(...(data || []));
          if (!data || data.length < PAGE) break;
        }
        return { data: all, error: null };
      };

      const { data: productsData, error: productsError } = await fetchAllPages((from, to) =>
        supabase
          .from('products')
          .select('id, name, lot, stock, available_sizes, available_colors, sku, description, image_url, additional_images, original_price, condition, category, brand')
          .eq('supplier_list_id', drop.supplier_list_id)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      );

      if (productsError) {
        Alert.alert('Errore', `Impossibile caricare i prodotti: ${productsError.message}`);
        return;
      }
      if (!productsData || productsData.length === 0) {
        Alert.alert('Nessun Prodotto', 'Non ci sono prodotti nella lista fornitore di questo drop');
        return;
      }

      console.log('[ExportOrders] Products loaded:', productsData.length);

      // 2. Carica le prenotazioni confermate/completate del drop
      console.log('[ExportOrders] Loading bookings for drop:', drop.id);
      const { data: bookings, error: bookingsError } = await fetchAllPages((from, to) =>
        supabase
          .from('bookings')
          .select('id, product_id, selected_size, selected_color')
          .eq('drop_id', drop.id)
          .in('status', ['confirmed', 'completed'])
          .order('id', { ascending: true })
          .range(from, to)
      );

      if (bookingsError) {
        Alert.alert('Errore', `Impossibile caricare le prenotazioni: ${bookingsError.message}`);
        return;
      }

      console.log('[ExportOrders] Bookings loaded:', bookings?.length ?? 0);

      // 3. Aggrega vendite per product_id|size|color
      const soldMap = new Map<string, number>();
      (bookings || []).forEach((b: any) => {
        const key = `${b.product_id}|${b.selected_size || 'N/A'}|${b.selected_color || 'N/A'}`;
        soldMap.set(key, (soldMap.get(key) || 0) + 1);
      });

      // 4. Costruisci righe Excel
      const rows: any[] = [];
      let rowIndex = 1;
      productsData.forEach((product: any) => {
        const sizes: string[] = Array.isArray(product.available_sizes) && product.available_sizes.length > 0
          ? product.available_sizes
          : ['N/A'];
        const colors: string[] = Array.isArray(product.available_colors) && product.available_colors.length > 0
          ? product.available_colors
          : ['N/A'];

        sizes.forEach((size) => {
          colors.forEach((color) => {
            const key = `${product.id}|${size}|${color}`;
            const sold = soldMap.get(key) || 0;
            const stockIniziale = Number(product.stock) || 0;
            rows.push({
              '#': rowIndex++,
              'SKU': product.sku || '',
              'Lotto': product.lot || '',
              'Nome': product.name,
              'Descrizione': product.description || '',
              'Immagine URL': product.image_url || '',
              'Immagini Aggiuntive': Array.isArray(product.additional_images) ? product.additional_images.join(', ') : (product.additional_images || ''),
              'Prezzo': Number(product.original_price) || 0,
              'Taglia': size === 'N/A' ? '' : size,
              'Colore': color === 'N/A' ? '' : color,
              'Condizione': product.condition || '',
              'Categoria': product.category || '',
              'Brand': product.brand || '',
              'Stock Iniziale': stockIniziale,
              'Venduto': sold,
              'Stock Aggiornato': stockIniziale - sold,
            });
          });
        });
      });

      console.log('[ExportOrders] Built stock rows:', rows.length);

      // 5. Genera Excel
      const worksheet = utils.json_to_sheet(rows);
      const workbook = utils.book_new();
      utils.book_append_sheet(workbook, worksheet, 'Carico Aggiornato');

      const wbout = write(workbook, { type: 'base64', bookType: 'xlsx' });
      const fileName = `carico_aggiornato_${drop.name.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.xlsx`;
      const fileUri = `${FileSystem.documentDirectory}${fileName}`;

      await FileSystem.writeAsStringAsync(fileUri, wbout, {
        encoding: FileSystem.EncodingType.Base64,
      });

      console.log('[ExportOrders] Stock file created:', fileUri);

      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${wbout}`;
        link.download = fileName;
        link.click();
        Alert.alert('Successo', 'File scaricato con successo!');
      } else {
        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(fileUri, {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            dialogTitle: 'Esporta Carico Aggiornato',
            UTI: 'com.microsoft.excel.xlsx',
          });
        } else {
          Alert.alert('Successo', `File salvato in: ${fileUri}`);
        }
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      console.error('Error exporting updated stock:', error);
      Alert.alert('Errore', 'Impossibile esportare il carico aggiornato');
    } finally {
      setExportingStock(null);
    }
  };

  const renderDrop = (drop: DropData) => {
    const isExporting = exporting === drop.id;
    const isExportingStock = exportingStock === drop.id;
    const supplierList = supplierLists.get(drop.supplier_list_id);
    const supplierProfile = supplierList ? profiles.get(supplierList.supplier_id) : null;
    const pickupPoint = pickupPoints.get(drop.pickup_point_id);
    
    const supplierName = supplierProfile?.full_name || 'Fornitore Sconosciuto';
    const supplierEmail = supplierProfile?.email || 'N/A';
    const pickupPointText = pickupPoint ? `${pickupPoint.name} - ${pickupPoint.city}` : 'N/A';
    
    // Use completed_at if available, otherwise use updated_at
    const completionDate = drop.completed_at || drop.updated_at;
    const completedDate = completionDate
      ? new Date(completionDate).toLocaleDateString('it-IT', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })
      : 'N/A';

    return (
      <View key={drop.id} style={styles.dropCard}>
        <View style={styles.dropHeader}>
          <View style={styles.dropInfo}>
            <Text style={styles.dropName}>{drop.name}</Text>
            <Text style={styles.dropDetail}>
              <IconSymbol 
                ios_icon_name="person.fill" 
                android_material_icon_name="person" 
                size={14} 
                color={colors.textSecondary} 
              />
              {' '}{supplierName}
            </Text>
            <Text style={styles.dropDetail}>
              <IconSymbol 
                ios_icon_name="envelope.fill" 
                android_material_icon_name="email" 
                size={14} 
                color={colors.textSecondary} 
              />
              {' '}{supplierEmail}
            </Text>
            <Text style={styles.dropDetail}>
              <IconSymbol 
                ios_icon_name="mappin.circle.fill" 
                android_material_icon_name="location-on" 
                size={14} 
                color={colors.textSecondary} 
              />
              {' '}{pickupPointText}
            </Text>
            <Text style={styles.dropDetail}>
              <IconSymbol 
                ios_icon_name="calendar" 
                android_material_icon_name="calendar-today" 
                size={14} 
                color={colors.textSecondary} 
              />
              {' '}Completato: {completedDate}
            </Text>
            <Text style={styles.dropDetail}>
              <IconSymbol 
                ios_icon_name="percent" 
                android_material_icon_name="percent" 
                size={14} 
                color={colors.success} 
              />
              {' '}Sconto finale: {Math.floor(drop.current_discount)}%
            </Text>
          </View>
        </View>

        <Pressable
          style={[styles.exportButton, isExporting && styles.exportButtonDisabled]}
          onPress={() => {
            console.log('[ExportOrders] Export button pressed for drop:', drop.id, drop.name);
            exportDropOrders(drop);
          }}
          disabled={isExporting}
        >
          {isExporting ? (
            <>
              <ActivityIndicator size="small" color="#FFF" />
              <Text style={styles.exportButtonText}>Esportazione...</Text>
            </>
          ) : (
            <>
              <IconSymbol 
                ios_icon_name="square.and.arrow.down.fill" 
                android_material_icon_name="download" 
                size={20} 
                color="#FFF" 
              />
              <Text style={styles.exportButtonText}>Esporta Ordini Excel</Text>
            </>
          )}
        </Pressable>

        <Pressable
          style={[styles.exportStockButton, isExportingStock && styles.exportButtonDisabled]}
          onPress={() => {
            console.log('[ExportOrders] Export stock button pressed for drop:', drop.id, drop.name);
            exportUpdatedStock(drop);
          }}
          disabled={isExportingStock}
        >
          {isExportingStock ? (
            <>
              <ActivityIndicator size="small" color="#FFF" />
              <Text style={styles.exportStockButtonText}>Esportazione...</Text>
            </>
          ) : (
            <>
              <IconSymbol
                ios_icon_name="arrow.down.doc.fill"
                android_material_icon_name="file-download"
                size={20}
                color="#FFF"
              />
              <Text style={styles.exportStockButtonText}>Esporta Carico Aggiornato</Text>
            </>
          )}
        </Pressable>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Caricamento drop completati...</Text>
      </View>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Esporta Ordini Fornitori',
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
        }}
      />
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.infoCard}>
          <IconSymbol 
            ios_icon_name="info.circle.fill" 
            android_material_icon_name="info" 
            size={20} 
            color={colors.info} 
          />
          <Text style={styles.infoText}>
            Esporta gli ordini dei drop completati in formato Excel per inviarli ai fornitori.
            Il file include tutti i prodotti ordinati, le quantità, e i dettagli del drop.
          </Text>
        </View>

        <ScrollView 
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {completedDrops.length > 0 ? (
            completedDrops.map(renderDrop)
          ) : (
            <View style={styles.emptyState}>
              <IconSymbol 
                ios_icon_name="tray" 
                android_material_icon_name="inbox" 
                size={64} 
                color={colors.textTertiary} 
              />
              <Text style={styles.emptyTitle}>Nessun Drop Completato</Text>
              <Text style={styles.emptyText}>
                I drop completati appariranno qui e potrai esportare gli ordini per i fornitori.
              </Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </>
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
    backgroundColor: colors.background,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 14,
    color: colors.textSecondary,
  },
  infoCard: {
    flexDirection: 'row',
    backgroundColor: colors.info + '10',
    borderWidth: 1,
    borderColor: colors.info + '30',
    borderRadius: 12,
    padding: 16,
    margin: 16,
    gap: 12,
  },
  infoText: {
    flex: 1,
    fontSize: 14,
    color: colors.text,
    lineHeight: 20,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  dropCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  dropHeader: {
    marginBottom: 16,
  },
  dropInfo: {
    gap: 8,
  },
  dropName: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 4,
  },
  dropDetail: {
    fontSize: 14,
    color: colors.textSecondary,
    flexDirection: 'row',
    alignItems: 'center',
  },
  exportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 14,
    borderRadius: 8,
    gap: 8,
  },
  exportButtonDisabled: {
    opacity: 0.6,
  },
  exportButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFF',
  },
  exportStockButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.success,
    paddingVertical: 14,
    borderRadius: 8,
    gap: 8,
    marginTop: 10,
  },
  exportStockButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFF',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 64,
    paddingHorizontal: 32,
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
    lineHeight: 20,
  },
});
