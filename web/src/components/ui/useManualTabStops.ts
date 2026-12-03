import { useState, type FocusEvent } from "react"

export function useManualTabStops(selected: string) {
  const [focusWithin, setFocusWithin] = useState(false)

  return {
    listFocusProps: {
      onFocus: () => setFocusWithin(true),
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusWithin(false)
      },
    },
    // 列表内由 Base UI 管方向键焦点；离开后把 Tab 入口交还给选中项。
    tabStopProps: (value: string) =>
      focusWithin ? {} : { tabIndex: value === selected ? 0 : -1 },
  }
}
