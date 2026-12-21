import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { colors } from '@/styles/commonStyles';

export type DropPaymentMode = 'cod' | 'card' | 'both';

export const PAYMENT_MODE_LABELS: Record<DropPaymentMode, string> = {
  cod: 'Al ritiro',
  card: 'Solo carta',
  both: 'Carta o al ritiro',
};

const OPTIONS: { value: DropPaymentMode; hint: string }[] = [
  { value: 'cod', hint: 'Il cliente paga quando ritira (come sempre)' },
  { value: 'card', hint: 'Il cliente paga con carta, addebitata alla chiusura del drop' },
  { value: 'both', hint: 'Il cliente sceglie al momento della prenotazione' },
];

export default function PaymentModePicker({ value, onChange, disabled }: {
  value: DropPaymentMode; onChange: (v: DropPaymentMode) => void; disabled?: boolean;
}) {
  return (
    <View style={styles.wrap}>
      {OPTIONS.map(o => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            onPress={() => { Haptics.selectionAsync(); onChange(o.value); }}
            style={[styles.option, selected && styles.optionSelected, disabled && styles.disabled]}
          >
            <View style={[styles.radio, selected && styles.radioSelected]}>
              {selected ? <View style={styles.radioDot} /> : null}
            </View>
            <View style={styles.textWrap}>
              <Text style={styles.label}>{PAYMENT_MODE_LABELS[o.value]}</Text>
              <Text style={styles.hint}>{o.hint}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56,
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
  },
  optionSelected: { borderColor: colors.text, borderWidth: 2 },
  disabled: { opacity: 0.5 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.textTertiary, alignItems: 'center', justifyContent: 'center' },
  radioSelected: { borderColor: colors.text },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.text },
  textWrap: { flex: 1 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  hint: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
});
