import { Text } from '@tarojs/components'

/** 结果结局标记（已给出分类 / 拒识 / 待复核 / 不作患者结论）。 */
export function OutcomeTag({ label, tone }: { label: string; tone: 'normal' | 'attention' | 'critical' }) {
  return <Text className={`mp-tag mp-tag--${tone}`}>{label}</Text>
}
