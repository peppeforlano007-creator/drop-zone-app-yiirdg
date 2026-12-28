import { ActionSheetIOS, Alert, Linking, Platform, Share } from 'react-native';

const APP_LINK = 'https://rdnstreetmarket.it';

export function buildProductShareMessage(p: {
  name: string;
  originalPrice: number;
  discountPct: number;
  dropName?: string | null;
}): string {
  const original = Number(p.originalPrice) || 0;
  const pct = Math.max(0, Number(p.discountPct) || 0);
  const price = original * (1 - pct / 100);
  const lines = [`🔥 ${p.name}`];
  if (original > 0) {
    lines.push(
      pct > 0
        ? `€${price.toFixed(2)} invece di €${original.toFixed(2)} (-${Math.round(pct)}%)`
        : `€${original.toFixed(2)}`
    );
  }
  if (p.dropName) lines.push(`Nel drop "${p.dropName}" su RDN STREET STOCK MARKET`);
  lines.push('Più acquistiamo, più risparmiamo! 🔥', APP_LINK);
  return lines.join('\n');
}

/** Opens WhatsApp with the message; falls back to the system share sheet. */
export async function shareOnWhatsApp(message: string) {
  const text = encodeURIComponent(message);
  try {
    await Linking.openURL(`whatsapp://send?text=${text}`);
    return;
  } catch (err) {
    console.log('[shareProduct] WhatsApp app not available, using share sheet:', err);
  }
  try {
    await Share.share({ message });
  } catch (err) {
    console.error('[shareProduct] Share sheet error:', err);
  }
}

/** Asks where to share: WhatsApp or the app's chat group. */
export function chooseShareTarget(onWhatsApp: () => void, onGroup: () => void) {
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: 'Condividi prodotto',
        options: ['WhatsApp', "Gruppo dell'app", 'Annulla'],
        cancelButtonIndex: 2,
      },
      (index) => {
        if (index === 0) onWhatsApp();
        else if (index === 1) onGroup();
      }
    );
    return;
  }
  Alert.alert('Condividi prodotto', 'Dove vuoi condividerlo?', [
    { text: 'Annulla', style: 'cancel' },
    { text: "Gruppo dell'app", onPress: onGroup },
    { text: 'WhatsApp', onPress: onWhatsApp },
  ], { cancelable: true });
}
