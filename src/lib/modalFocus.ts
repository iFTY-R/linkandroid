import {nextTick, watch, type Ref} from 'vue'

/** 记录弹窗打开前的控件，关闭动画结束后仅在焦点丢失时归还。 */
export function useModalFocus(visible: Ref<boolean>, focusFirst: () => void) {
    let trigger: HTMLElement | null = null
    watch(visible, (open) => {
        if (!open) return
        trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
        nextTick(() => {
            if (visible.value) focusFirst()
        })
    })
    return () =>
        nextTick(() => {
            const current = document.activeElement
            if (!visible.value && (current === document.body || !current?.getClientRects().length)) trigger?.focus()
        })
}

/** 在 Arco 弹窗容器上处理边界 Tab。输入法选词期间拦住向外冒泡的提交和关闭快捷键。 */
export function handleModalKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) {
        event.stopPropagation()
        return
    }
    if (event.key !== 'Tab' || !(event.currentTarget instanceof HTMLElement)) return
    const controls = event.currentTarget.querySelectorAll<HTMLElement>(
        'input:enabled, button:enabled, summary, [tabindex="0"]',
    )
    const targets = Array.from(controls).filter(
        (el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length,
    )
    const first = targets[0]
    const last = targets[targets.length - 1]
    if (!first || event.target !== (event.shiftKey ? first : last)) return
    event.preventDefault()
    const next = event.shiftKey ? last : first
    next.focus()
}
