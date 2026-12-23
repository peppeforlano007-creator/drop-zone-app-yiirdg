
import { Stack, router } from 'expo-router';
import { colors } from '@/styles/commonStyles';
import { SafeAreaView } from 'react-native-safe-area-context';
import { IconSymbol } from '@/components/IconSymbol';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  ActivityIndicator,
  RefreshControl,
  Modal,
  TextInput,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import React, { useState, useEffect } from 'react';
import * as Haptics from 'expo-haptics';
import { supabase } from '@/app/integrations/supabase/client';
import { PAYMENT_MODE_LABELS, type DropPaymentMode } from '@/components/PaymentModePicker';
import { parseAnnouncedDate, toAnnouncedDateValue, formatAnnouncedLong, formatAnnouncedShort } from '@/utils/dropAnnouncement';

// Loaded only when the admin opens the date sheet, so app startup never depends on it.
function AnnounceDatePicker(props: any) {
  const Picker = require('@react-native-community/datetimepicker').default;
  return <Picker {...props} />;
}

interface Drop {
  id: string;
  name: string;
  status: 'pending_approval' | 'approved' | 'active' | 'inactive' | 'completed' | 'expired' | 'cancelled';
  archived?: boolean;
  current_discount: number;
  current_value: number;
  target_value: number;
  start_time: string;
  end_time: string;
  pickup_point_id: string;
  supplier_list_id: string;
  approved_at?: string;
  activated_at?: string;
  deactivated_at?: string;
  description?: string | null;
  payment_mode?: DropPaymentMode | null;
  announced_activation_date?: string | null;
  pickup_points?: {
    name: string;
    city: string;
  };
  supplier_lists?: {
    name: string;
    min_discount: number;
    max_discount: number;
    min_reservation_value: number;
  };
}

export default function ManageDropsScreen() {
  const [drops, setDrops] = useState<Drop[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<'all' | 'pending_approval' | 'approved' | 'active' | 'inactive' | 'archived'>('all');
  const [editDescModal, setEditDescModal] = useState<{ dropId: string; current: string } | null>(null);
  const [editDescText, setEditDescText] = useState('');
  const [editNameModal, setEditNameModal] = useState<{ dropId: string; current: string } | null>(null);
  const [editNameText, setEditNameText] = useState('');
  const [announceModal, setAnnounceModal] = useState<{ drop: Drop; date: Date } | null>(null);
  const [savingAnnounce, setSavingAnnounce] = useState(false);

  useEffect(() => {
    loadDrops();
  }, []);

  const startOfToday = () => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  };

  const openAnnounceModal = (drop: Drop) => {
    const current = parseAnnouncedDate(drop.announced_activation_date);
    const today = startOfToday();
    const fallback = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3);
    setAnnounceModal({ drop, date: current && current >= today ? current : fallback });
  };

  // Only an announcement shown to customers: it never activates the drop by itself.
  const saveAnnouncedDate = async (value: string | null) => {
    if (!announceModal) return;
    const dropId = announceModal.drop.id;
    setSavingAnnounce(true);
    const { error } = await supabase.from('drops').update({ announced_activation_date: value } as any).eq('id', dropId);
    setSavingAnnounce(false);
    if (error) {
      console.error('[ManageDrops] Error saving announced date:', error);
      Alert.alert('Errore', 'Impossibile salvare la data. Riprova.');
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setDrops(prev => prev.map(d => (d.id === dropId ? { ...d, announced_activation_date: value } : d)));
    setAnnounceModal(null);
  };

  const pickAnnounceDateAndroid = () => {
    if (!announceModal) return;
    const { DateTimePickerAndroid } = require('@react-native-community/datetimepicker');
    DateTimePickerAndroid.open({
      value: announceModal.date,
      mode: 'date',
      minimumDate: startOfToday(),
      onChange: (event: any, selected?: Date) => {
        if (event.type === 'set' && selected) {
          setAnnounceModal(prev => (prev ? { ...prev, date: selected } : prev));
        }
      },
    });
  };

  const handleEditPaymentMode = (drop: Drop) => {
    if (drop.status === 'completed' || drop.status === 'expired') {
      Alert.alert('Drop chiuso', 'Il metodo di pagamento non si può più cambiare.');
      return;
    }
    const current = (drop.payment_mode ?? 'cod') as DropPaymentMode;
    const save = async (mode: DropPaymentMode) => {
      if (mode === current) return;
      const { error } = await supabase.from('drops').update({ payment_mode: mode }).eq('id', drop.id);
      if (error) {
        console.error('[ManageDrops] Error updating payment mode:', error);
        Alert.alert('Errore', 'Impossibile salvare il metodo di pagamento. Riprova.');
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setDrops(prev => prev.map(d => (d.id === drop.id ? { ...d, payment_mode: mode } : d)));
    };
    Alert.alert(
      'Metodo di pagamento',
      `Attuale: ${PAYMENT_MODE_LABELS[current]}.` + (drop.status === 'active'
        ? '\n\nIl drop è già attivo: la modifica vale solo per le prossime prenotazioni. Quelle già fatte restano come sono.'
        : ''),
      [
        ...(['cod', 'card', 'both'] as DropPaymentMode[]).filter(m => m !== current)
          .map(m => ({ text: PAYMENT_MODE_LABELS[m], onPress: () => { save(m); } })),
        { text: 'Annulla', style: 'cancel' as const },
      ],
    );
  };

  const loadDrops = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('drops')
        .select(`
          *,
          pickup_points (
            name,
            city
          ),
          supplier_lists (
            name,
            min_discount,
            max_discount,
            min_reservation_value
          )
        `)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error loading drops:', error);
        Alert.alert('Errore', 'Impossibile caricare i drop');
        return;
      }

      setDrops(data || []);
    } catch (error) {
      console.error('Error loading drops:', error);
      Alert.alert('Errore', 'Si è verificato un errore');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    loadDrops();
  };

  const handleEditDescription = (dropId: string, currentDescription: string) => {
    console.log('[ManageDrops] Edit description pressed for drop:', dropId);
    if (Platform.OS === 'ios') {
      Alert.prompt(
        'Descrizione Drop',
        'Inserisci una breve descrizione visibile agli utenti (max 200 caratteri):',
        async (newDescription) => {
          if (newDescription === undefined) return;
          const trimmed = newDescription.trim().slice(0, 200);
          console.log('[ManageDrops] Saving description via Alert.prompt:', { dropId, trimmed });
          const { error } = await supabase
            .from('drops')
            .update({ description: trimmed || null })
            .eq('id', dropId);
          if (error) {
            console.error('[ManageDrops] Error updating description:', error);
            Alert.alert('Errore', 'Impossibile aggiornare la descrizione');
          } else {
            console.log('[ManageDrops] Description updated successfully');
            loadDrops();
          }
        },
        'plain-text',
        currentDescription
      );
    } else {
      setEditDescText(currentDescription);
      setEditDescModal({ dropId, current: currentDescription });
    }
  };

  const handleEditName = (dropId: string, currentName: string) => {
    console.log('[ManageDrops] Edit name pressed for drop:', dropId);
    if (Platform.OS === 'ios') {
      Alert.prompt(
        'Nome Drop',
        'Inserisci il nome del drop (max 100 caratteri):',
        async (newName) => {
          if (newName === undefined) return;
          const trimmed = newName.trim().slice(0, 100);
          console.log('[ManageDrops] Saving name via Alert.prompt:', { dropId, trimmed });
          const { error } = await supabase
            .from('drops')
            .update({ name: trimmed })
            .eq('id', dropId);
          if (error) {
            console.error('[ManageDrops] Error updating name:', error);
            Alert.alert('Errore', 'Impossibile aggiornare il nome');
          } else {
            console.log('[ManageDrops] Name updated successfully');
            loadDrops();
          }
        },
        'plain-text',
        currentName
      );
    } else {
      setEditNameText(currentName);
      setEditNameModal({ dropId, current: currentName });
    }
  };

  const handleSaveName = async () => {
    if (!editNameModal) return;
    const trimmed = editNameText.trim().slice(0, 100);
    console.log('[ManageDrops] Saving name via modal:', { dropId: editNameModal.dropId, trimmed });
    const { error } = await supabase
      .from('drops')
      .update({ name: trimmed })
      .eq('id', editNameModal.dropId);
    if (error) {
      console.error('[ManageDrops] Error updating name:', error);
      Alert.alert('Errore', 'Impossibile aggiornare il nome');
    } else {
      console.log('[ManageDrops] Name updated successfully');
      setEditNameModal(null);
      loadDrops();
    }
  };

  const handleSaveDescription = async () => {
    if (!editDescModal) return;
    const trimmed = editDescText.trim().slice(0, 200);
    console.log('[ManageDrops] Saving description via modal:', { dropId: editDescModal.dropId, trimmed });
    const { error } = await supabase
      .from('drops')
      .update({ description: trimmed || null })
      .eq('id', editDescModal.dropId);
    if (error) {
      console.error('[ManageDrops] Error updating description:', error);
      Alert.alert('Errore', 'Impossibile aggiornare la descrizione');
    } else {
      console.log('[ManageDrops] Description updated successfully');
      setEditDescModal(null);
      loadDrops();
    }
  };

  const handleCreateDrop = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/admin/create-drop');
  };

  const handleViewSuggestions = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/admin/drop-suggestions');
  };

  const handleApproveDrop = async (dropId: string, dropName: string) => {
    Alert.alert(
      'Approva Drop',
      `Sei sicuro di voler approvare il drop "${dropName}"?`,
      [
        { text: 'Annulla', style: 'cancel' },
        {
          text: 'Approva',
          style: 'default',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('drops')
                .update({
                  status: 'approved',
                  approved_at: new Date().toISOString(),
                })
                .eq('id', dropId);

              if (error) {
                console.error('Error approving drop:', error);
                Alert.alert('Errore', 'Impossibile approvare il drop');
                return;
              }

              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert('Successo', 'Drop approvato con successo');
              loadDrops();
            } catch (error) {
              console.error('Error approving drop:', error);
              Alert.alert('Errore', 'Si è verificato un errore');
            }
          },
        },
      ]
    );
  };

  const handleActivateDrop = async (dropId: string, dropName: string, pickupPointId: string | null) => {
    Alert.alert(
      'Attiva Drop',
      `Sei sicuro di voler attivare il drop "${dropName}"?`,
      [
        { text: 'Annulla', style: 'cancel' },
        {
          text: 'Attiva',
          style: 'default',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('drops')
                .update({
                  status: 'active',
                  activated_at: new Date().toISOString(),
                  start_time: new Date().toISOString(),
                })
                .eq('id', dropId);

              if (error) {
                console.error('Error activating drop:', error);
                Alert.alert('Errore', 'Impossibile attivare il drop');
                return;
              }

              console.log('[handleActivateDrop] Drop activated, sending notifications for dropId:', dropId, 'pickupPointId:', pickupPointId);

              // Send in-app + push notifications only to consumers at the same pickup point
              try {
                // PostgREST returns at most 1000 rows per request: read in blocks until all are loaded.
                const PAGE = 1000;
                const consumers: { user_id: string; push_token: string | null }[] = [];
                for (let from = 0; ; from += PAGE) {
                  let pageQuery = supabase
                    .from('profiles')
                    .select('user_id, push_token')
                    .eq('role', 'consumer')
                    .order('user_id', { ascending: true })
                    .range(from, from + PAGE - 1);
                  if (pickupPointId) {
                    pageQuery = pageQuery.eq('pickup_point_id', pickupPointId);
                  }
                  const { data: page, error: pageError } = await pageQuery;
                  if (pageError) {
                    console.error('[handleActivateDrop] Error reading consumers:', pageError);
                    break;
                  }
                  consumers.push(...((page as any[]) || []));
                  if (!page || page.length < PAGE) break;
                }

                console.log('[handleActivateDrop] Fetched', consumers.length, 'consumers for pickupPointId:', pickupPointId);

                // Customers who already have the notification for this drop (avoids duplicates on a second activation).
                const alreadyNotified = new Set<string>();
                for (let from = 0; ; from += PAGE) {
                  const { data: existing } = await supabase
                    .from('notifications')
                    .select('user_id')
                    .eq('type', 'drop_activated')
                    .eq('related_id', dropId)
                    .order('user_id', { ascending: true })
                    .range(from, from + PAGE - 1);
                  (existing || []).forEach((r: any) => alreadyNotified.add(r.user_id));
                  if (!existing || existing.length < PAGE) break;
                }

                const toNotify = consumers.filter(c => !alreadyNotified.has(c.user_id));
                const notifRows = toNotify.map(c => ({
                  user_id: c.user_id,
                  title: 'Nuovo Drop Disponibile! 🎉',
                  message: `Il drop "${dropName}" è ora attivo. Controlla ora per non perdere le migliori offerte!`,
                  type: 'drop_activated',
                  related_id: dropId,
                  related_type: 'drop',
                  read: false,
                }));

                for (let i = 0; i < notifRows.length; i += 500) {
                  const { error: notifInsertError } = await supabase
                    .from('notifications')
                    .insert(notifRows.slice(i, i + 500));
                  if (notifInsertError) {
                    console.error('[handleActivateDrop] Error inserting notifications:', notifInsertError);
                  }
                }
                console.log('[handleActivateDrop] Inserted', notifRows.length, 'notification rows');

                // Push in blocks of 100 (Expo's batch limit), only to customers who had no notification yet.
                const tokens = toNotify
                  .map(c => c.push_token)
                  .filter((t): t is string => !!t && t.startsWith('ExponentPushToken'));
                console.log('[handleActivateDrop] Sending push to', tokens.length, 'consumers with tokens');
                for (let i = 0; i < tokens.length; i += 100) {
                  const messages = tokens.slice(i, i + 100).map(to => ({
                    to,
                    sound: 'default',
                    title: 'Nuovo Drop Disponibile! 🎉',
                    body: `Il drop "${dropName}" è ora attivo. Controlla ora!`,
                    data: { type: 'drop_activated', dropId },
                    priority: 'high',
                  }));
                  try {
                    await fetch('https://exp.host/--/api/v2/push/send', {
                      method: 'POST',
                      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
                      body: JSON.stringify(messages),
                    });
                  } catch (pushError) {
                    console.warn('[handleActivateDrop] Push block failed:', pushError);
                  }
                  // Expo allows ~600 pushes per second: a short pause between blocks stays well under it.
                  await new Promise(resolve => setTimeout(resolve, 400));
                }
                await supabase.from('drops').update({ push_notifications_sent: true }).eq('id', dropId);
              } catch (notifError) {
                console.error('[handleActivateDrop] Notification error (non-blocking):', notifError);
              }

              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert('Successo', 'Drop attivato con successo');
              loadDrops();
            } catch (error) {
              console.error('Error activating drop:', error);
              Alert.alert('Errore', 'Si è verificato un errore');
            }
          },
        },
      ]
    );
  };

  const handleDeactivateDrop = async (dropId: string, dropName: string) => {
    Alert.alert(
      'Disattiva Drop',
      `Sei sicuro di voler disattivare il drop "${dropName}"?`,
      [
        { text: 'Annulla', style: 'cancel' },
        {
          text: 'Disattiva',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('drops')
                .update({
                  status: 'inactive',
                  deactivated_at: new Date().toISOString(),
                })
                .eq('id', dropId);

              if (error) {
                console.error('Error deactivating drop:', error);
                Alert.alert('Errore', 'Impossibile disattivare il drop');
                return;
              }

              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert('Successo', 'Drop disattivato con successo');
              loadDrops();
            } catch (error) {
              console.error('Error deactivating drop:', error);
              Alert.alert('Errore', 'Si è verificato un errore');
            }
          },
        },
      ]
    );
  };

  const handleDeleteDrop = (dropId: string, dropName: string) => {
    console.log('[admin] delete drop pressed:', dropId, dropName);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      'Elimina Drop',
      `Sei sicuro di voler eliminare il drop "${dropName}"? L'operazione non può essere annullata.`,
      [
        { text: 'Annulla', style: 'cancel' },
        {
          text: 'Elimina',
          style: 'destructive',
          onPress: async () => {
            try {
              console.log('[admin] confirming delete for drop:', dropId);
              const { error } = await supabase
                .from('drops')
                .delete()
                .eq('id', dropId);

              if (error) {
                console.error('[admin] error deleting drop:', error);
                Alert.alert('Errore', 'Impossibile eliminare il drop: ' + error.message);
                return;
              }

              console.log('[admin] drop deleted successfully:', dropId);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              loadDrops();
            } catch (error) {
              console.error('[admin] exception deleting drop:', error);
              Alert.alert('Errore', 'Si è verificato un errore durante l\'eliminazione');
            }
          },
        },
      ]
    );
  };

  const handleCompleteDrop = (dropId: string, dropName: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push({
      pathname: '/admin/complete-drop',
      params: { dropId, dropName },
    });
  };

  const handleViewAnalytics = (dropId: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push({
      pathname: '/admin/drop-analytics',
      params: { dropId },
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending_approval':
        return colors.warning;
      case 'approved':
        return colors.info;
      case 'active':
        return colors.success;
      case 'inactive':
        return colors.textTertiary;
      case 'completed':
        return colors.primary;
      case 'expired':
        return colors.error;
      case 'cancelled':
        return colors.error;
      default:
        return colors.textSecondary;
    }
  };

  const getStatusText = (status: string) => {
    switch (status) {
      case 'pending_approval':
        return 'In Attesa';
      case 'approved':
        return 'Approvato';
      case 'active':
        return 'Attivo';
      case 'inactive':
        return 'Disattivato';
      case 'completed':
        return 'Completato';
      case 'expired':
        return 'Scaduto';
      case 'cancelled':
        return 'Annullato';
      default:
        return status;
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'pending_approval':
        return { ios: 'clock.badge.exclamationmark', android: 'pending_actions' };
      case 'approved':
        return { ios: 'checkmark.circle', android: 'check_circle' };
      case 'active':
        return { ios: 'bolt.circle.fill', android: 'flash_on' };
      case 'inactive':
        return { ios: 'pause.circle', android: 'pause_circle' };
      case 'completed':
        return { ios: 'checkmark.circle.fill', android: 'check_circle' };
      case 'expired':
        return { ios: 'xmark.circle', android: 'cancel' };
      case 'cancelled':
        return { ios: 'xmark.circle.fill', android: 'cancel' };
      default:
        return { ios: 'circle', android: 'circle' };
    }
  };

  const filteredDrops = filter === 'all'
    ? drops
    : filter === 'archived'
    ? drops.filter(drop => drop.archived === true)
    : drops.filter(drop => drop.status === filter && !drop.archived);

  const renderDrop = (drop: Drop) => {
    const statusIcon = getStatusIcon(drop.status);
    const canApprove = drop.status === 'pending_approval';
    const canActivate = drop.status === 'approved' || drop.status === 'inactive';
    const canAnnounce = canActivate || drop.status === 'pending_approval';
    const announcedDate = parseAnnouncedDate(drop.announced_activation_date);
    const canDeactivate = drop.status === 'active';
    const canComplete = drop.status === 'active';
    const canViewAnalytics = drop.status === 'active' || drop.status === 'completed';

    return (
      <View key={drop.id} style={styles.dropCard}>
        <View style={styles.dropHeader}>
          <View style={styles.dropInfo}>
            <Text style={styles.dropName}>{drop.name}</Text>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                handleEditName(drop.id, drop.name);
              }}
              style={styles.editDescriptionBtn}
            >
              <Text style={styles.editDescriptionBtnText}>✏️ Modifica nome</Text>
            </Pressable>
            <Text style={styles.dropLocation}>
              {drop.pickup_points?.city || 'N/A'} - {drop.pickup_points?.name || 'N/A'}
            </Text>
            <Text style={styles.dropSupplier}>
              Lista: {drop.supplier_lists?.name || 'N/A'}
            </Text>
            {drop.description ? (
              <Text style={styles.dropDescription} numberOfLines={2}>{drop.description}</Text>
            ) : null}
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                handleEditPaymentMode(drop);
              }}
              style={styles.editDescriptionBtn}
            >
              <Text style={styles.editDescriptionBtnText}>
                💳 Pagamento: {PAYMENT_MODE_LABELS[(drop.payment_mode ?? 'cod') as DropPaymentMode]} · Modifica
              </Text>
            </Pressable>
            {canAnnounce && (
              <Pressable
                testID={`admin-announce-date-${drop.id}`}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  openAnnounceModal(drop);
                }}
                style={styles.editDescriptionBtn}
              >
                <Text style={styles.editDescriptionBtnText}>
                  {announcedDate
                    ? `📅 Si attiva il ${formatAnnouncedShort(announcedDate)} · Modifica`
                    : '📅 Annuncia data di attivazione'}
                </Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                handleEditDescription(drop.id, drop.description || '');
              }}
              style={styles.editDescriptionBtn}
            >
              <Text style={styles.editDescriptionBtnText}>
                {drop.description ? '✏️ Modifica descrizione' : '+ Aggiungi descrizione'}
              </Text>
            </Pressable>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <View style={[styles.statusBadge, { backgroundColor: getStatusColor(drop.status) + '20' }]}>
              <IconSymbol
                ios_icon_name={statusIcon.ios}
                android_material_icon_name={statusIcon.android}
                size={16}
                color={getStatusColor(drop.status)}
              />
              <Text style={[styles.statusText, { color: getStatusColor(drop.status) }]}>
                {getStatusText(drop.status)}
              </Text>
            </View>
            {drop.archived && (
              <View style={[styles.statusBadge, { backgroundColor: '#6B728020', marginTop: 4 }]}>
                <Text style={[styles.statusText, { color: '#6B7280' }]}>Archiviato</Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.dropStats}>
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>Sconto Attuale</Text>
            <Text style={styles.statValue}>{drop.current_discount}%</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>Valore Attuale</Text>
            <Text style={styles.statValue}>€{drop.current_value.toLocaleString()}</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>Obiettivo</Text>
            <Text style={styles.statValue}>€{drop.target_value.toLocaleString()}</Text>
          </View>
        </View>

        <View style={styles.dropActions}>
          {canViewAnalytics && (
            <Pressable
              style={({ pressed }) => [
                styles.actionButton,
                styles.analyticsButton,
                pressed && styles.actionButtonPressed,
              ]}
              onPress={() => handleViewAnalytics(drop.id)}
            >
              <IconSymbol
                ios_icon_name="chart.bar.fill"
                android_material_icon_name="analytics"
                size={18}
                color="#fff"
              />
              <Text style={styles.actionButtonText}>Analytics</Text>
            </Pressable>
          )}

          {canApprove && (
            <Pressable
              style={({ pressed }) => [
                styles.actionButton,
                styles.approveButton,
                pressed && styles.actionButtonPressed,
              ]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                handleApproveDrop(drop.id, drop.name);
              }}
            >
              <IconSymbol
                ios_icon_name="checkmark.circle.fill"
                android_material_icon_name="check-circle"
                size={18}
                color="#fff"
              />
              <Text style={styles.actionButtonText}>Approva</Text>
            </Pressable>
          )}

          {canActivate && (
            <Pressable
              style={({ pressed }) => [
                styles.actionButton,
                styles.activateButton,
                pressed && styles.actionButtonPressed,
              ]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                handleActivateDrop(drop.id, drop.name, drop.pickup_point_id);
              }}
            >
              <IconSymbol
                ios_icon_name="bolt.circle.fill"
                android_material_icon_name="flash-on"
                size={18}
                color="#fff"
              />
              <Text style={styles.actionButtonText}>Attiva</Text>
            </Pressable>
          )}

          {canDeactivate && (
            <Pressable
              style={({ pressed }) => [
                styles.actionButton,
                styles.deactivateButton,
                pressed && styles.actionButtonPressed,
              ]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                handleDeactivateDrop(drop.id, drop.name);
              }}
            >
              <IconSymbol
                ios_icon_name="pause.circle.fill"
                android_material_icon_name="pause-circle"
                size={18}
                color="#fff"
              />
              <Text style={styles.actionButtonText}>Disattiva</Text>
            </Pressable>
          )}

          {canComplete && (
            <Pressable
              style={({ pressed }) => [
                styles.actionButton,
                styles.completeButton,
                pressed && styles.actionButtonPressed,
              ]}
              onPress={() => handleCompleteDrop(drop.id, drop.name)}
            >
              <IconSymbol
                ios_icon_name="checkmark.circle.fill"
                android_material_icon_name="check-circle"
                size={18}
                color="#fff"
              />
              <Text style={styles.actionButtonText}>Completa</Text>
            </Pressable>
          )}

          <Pressable
            style={({ pressed }) => [
              styles.actionButton,
              styles.deleteButton,
              pressed && styles.actionButtonPressed,
            ]}
            onPress={() => handleDeleteDrop(drop.id, drop.name)}
          >
            <IconSymbol
              ios_icon_name="trash.fill"
              android_material_icon_name="delete"
              size={18}
              color="#fff"
            />
            <Text style={styles.actionButtonText}>Elimina</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Caricamento drop...</Text>
      </View>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Gestisci Drop',
        }}
      />
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        {/* Action Buttons - Fixed at top */}
        <View style={styles.createDropContainer}>
          <Pressable
            style={({ pressed }) => [
              styles.suggestionsButton,
              pressed && styles.createDropButtonPressed,
            ]}
            onPress={handleViewSuggestions}
          >
            <IconSymbol
              ios_icon_name="lightbulb.fill"
              android_material_icon_name="lightbulb"
              size={20}
              color="#fff"
            />
            <Text style={styles.createDropButtonText}>Suggerimenti Drop</Text>
          </Pressable>
          
          <Pressable
            style={({ pressed }) => [
              styles.createDropButton,
              pressed && styles.createDropButtonPressed,
            ]}
            onPress={handleCreateDrop}
          >
            <IconSymbol
              ios_icon_name="plus.circle.fill"
              android_material_icon_name="add-circle"
              size={20}
              color="#fff"
            />
            <Text style={styles.createDropButtonText}>Crea Drop Manuale</Text>
          </Pressable>
        </View>

        <View style={styles.filterContainer}>
          <ScrollView 
            horizontal 
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScrollContent}
          >
            {[
              { key: 'all', label: 'Tutti' },
              { key: 'pending_approval', label: 'In Attesa' },
              { key: 'approved', label: 'Approvati' },
              { key: 'active', label: 'Attivi' },
              { key: 'inactive', label: 'Disattivati' },
              { key: 'archived', label: 'Archiviati' },
            ].map((item) => (
              <Pressable
                key={item.key}
                style={({ pressed }) => [
                  styles.filterButton,
                  filter === item.key && styles.filterButtonActive,
                  pressed && styles.filterButtonPressed,
                ]}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setFilter(item.key as any);
                }}
              >
                <Text
                  style={[
                    styles.filterButtonText,
                    filter === item.key && styles.filterButtonTextActive,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.contentContainer}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
            />
          }
        >
          {filteredDrops.length > 0 ? (
            filteredDrops.map(renderDrop)
          ) : (
            <View style={styles.emptyState}>
              <IconSymbol
                ios_icon_name="tray"
                android_material_icon_name="inbox"
                size={64}
                color={colors.textTertiary}
              />
              <Text style={styles.emptyTitle}>Nessun drop trovato</Text>
              <Text style={styles.emptyText}>
                Non ci sono drop con il filtro selezionato
              </Text>
              <Pressable
                style={({ pressed }) => [
                  styles.emptyActionButton,
                  pressed && styles.emptyActionButtonPressed,
                ]}
                onPress={handleCreateDrop}
              >
                <IconSymbol
                  ios_icon_name="plus.circle"
                  android_material_icon_name="add-circle"
                  size={20}
                  color={colors.primary}
                />
                <Text style={styles.emptyActionButtonText}>Crea Drop Manuale</Text>
              </Pressable>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>

      {/* Android name edit modal */}
      <Modal
        visible={editNameModal !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditNameModal(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalContainer}>
            <Text style={styles.modalTitle}>Nome Drop</Text>
            <Text style={styles.modalSubtitle}>
              Inserisci il nome del drop (max 100 caratteri):
            </Text>
            <TextInput
              style={styles.modalSingleLineInput}
              value={editNameText}
              onChangeText={setEditNameText}
              placeholder="Nome del drop..."
              placeholderTextColor={colors.textSecondary}
              maxLength={100}
              autoFocus
            />
            <Text style={styles.modalCharCount}>{editNameText.length}/100</Text>
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalButton, styles.modalButtonCancel]}
                onPress={() => {
                  console.log('[ManageDrops] Name edit cancelled');
                  setEditNameModal(null);
                }}
              >
                <Text style={styles.modalButtonCancelText}>Annulla</Text>
              </Pressable>
              <Pressable
                style={[styles.modalButton, styles.modalButtonSave]}
                onPress={handleSaveName}
              >
                <Text style={styles.modalButtonSaveText}>Salva</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Android description edit modal */}
      <Modal
        visible={editDescModal !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditDescModal(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalContainer}>
            <Text style={styles.modalTitle}>Descrizione Drop</Text>
            <Text style={styles.modalSubtitle}>
              Inserisci una breve descrizione visibile agli utenti (max 200 caratteri):
            </Text>
            <TextInput
              style={styles.modalTextInput}
              value={editDescText}
              onChangeText={setEditDescText}
              placeholder="Breve descrizione del drop..."
              placeholderTextColor={colors.textSecondary}
              multiline
              numberOfLines={4}
              maxLength={200}
              autoFocus
            />
            <Text style={styles.modalCharCount}>{editDescText.length}/200</Text>
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalButton, styles.modalButtonCancel]}
                onPress={() => {
                  console.log('[ManageDrops] Description edit cancelled');
                  setEditDescModal(null);
                }}
              >
                <Text style={styles.modalButtonCancelText}>Annulla</Text>
              </Pressable>
              <Pressable
                style={[styles.modalButton, styles.modalButtonSave]}
                onPress={handleSaveDescription}
              >
                <Text style={styles.modalButtonSaveText}>Salva</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {/* Announced activation date */}
      <Modal
        visible={announceModal !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setAnnounceModal(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <Text style={styles.modalTitle}>Data di attivazione</Text>
            <Text style={styles.modalSubtitle}>
              I clienti vedranno "Si attiva il …" e il conto alla rovescia. È solo un annuncio: il drop va comunque attivato a mano.
            </Text>
            {announceModal && (
              Platform.OS === 'ios' ? (
                <AnnounceDatePicker
                  value={announceModal.date}
                  mode="date"
                  display="inline"
                  locale="it-IT"
                  minimumDate={startOfToday()}
                  accentColor={colors.primary}
                  onChange={(_: any, selected?: Date) => {
                    if (selected) setAnnounceModal(prev => (prev ? { ...prev, date: selected } : prev));
                  }}
                />
              ) : (
                <Pressable
                  style={[styles.modalButton, styles.modalButtonCancel, { marginVertical: 12 }]}
                  onPress={pickAnnounceDateAndroid}
                >
                  <Text style={styles.modalButtonCancelText}>
                    📅 {formatAnnouncedLong(announceModal.date)} · Cambia
                  </Text>
                </Pressable>
              )
            )}
            {announceModal?.drop.announced_activation_date ? (
              <Pressable
                testID="admin-announce-clear"
                disabled={savingAnnounce}
                style={{ alignSelf: 'center', paddingVertical: 10 }}
                onPress={() => saveAnnouncedDate(null)}
              >
                <Text style={{ color: colors.error, fontWeight: '600' }}>Togli data</Text>
              </Pressable>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalButton, styles.modalButtonCancel]}
                onPress={() => setAnnounceModal(null)}
              >
                <Text style={styles.modalButtonCancelText}>Annulla</Text>
              </Pressable>
              <Pressable
                testID="admin-announce-save"
                disabled={savingAnnounce}
                style={[styles.modalButton, styles.modalButtonSave]}
                onPress={() => announceModal && saveAnnouncedDate(toAnnouncedDateValue(announceModal.date))}
              >
                {savingAnnounce
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.modalButtonSaveText}>Salva</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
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
  createDropContainer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    gap: 8,
  },
  suggestionsButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FF9800',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    gap: 8,
  },
  createDropButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    gap: 8,
  },
  createDropButtonPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.98 }],
  },
  createDropButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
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
  dropCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dropHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  dropInfo: {
    flex: 1,
    marginRight: 12,
  },
  dropName: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 4,
  },
  dropLocation: {
    fontSize: 14,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  dropSupplier: {
    fontSize: 13,
    color: colors.textTertiary,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    gap: 4,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  dropStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statLabel: {
    fontSize: 11,
    color: colors.textTertiary,
    marginBottom: 4,
  },
  statValue: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  dropActions: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  actionButton: {
    flex: 1,
    minWidth: '45%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 8,
    gap: 6,
  },
  actionButtonPressed: {
    opacity: 0.7,
    transform: [{ scale: 0.98 }],
  },
  analyticsButton: {
    backgroundColor: '#9333EA',
  },
  approveButton: {
    backgroundColor: colors.info,
  },
  activateButton: {
    backgroundColor: colors.success,
  },
  deactivateButton: {
    backgroundColor: colors.error,
  },
  completeButton: {
    backgroundColor: '#4CAF50',
  },
  deleteButton: {
    backgroundColor: '#DC2626',
  },
  actionButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#fff',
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
    marginBottom: 24,
  },
  emptyActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.primary,
    backgroundColor: colors.card,
  },
  emptyActionButtonPressed: {
    opacity: 0.7,
    transform: [{ scale: 0.98 }],
  },
  emptyActionButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.primary,
  },
  dropDescription: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 4,
    fontStyle: 'italic',
  },
  editDescriptionBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  editDescriptionBtnText: {
    fontSize: 13,
    color: colors.primary,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalContainer: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 24,
    width: '100%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 8,
  },
  modalSubtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    marginBottom: 16,
    lineHeight: 20,
  },
  modalTextInput: {
    backgroundColor: colors.background,
    borderRadius: 10,
    padding: 14,
    color: colors.text,
    fontSize: 15,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 100,
    textAlignVertical: 'top',
  },
  modalSingleLineInput: {
    backgroundColor: colors.background,
    borderRadius: 10,
    padding: 14,
    color: colors.text,
    fontSize: 15,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalCharCount: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'right',
    marginTop: 4,
    marginBottom: 16,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 12,
  },
  modalButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  modalButtonCancel: {
    backgroundColor: colors.border,
  },
  modalButtonSave: {
    backgroundColor: colors.primary,
  },
  modalButtonCancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  modalButtonSaveText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
  },
});
