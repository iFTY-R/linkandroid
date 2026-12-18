import {Message, Modal} from '@arco-design/web-vue'
import Prompt from './components/Prompt.vue'
import {h, nextTick} from 'vue'
import {t} from '../lang'

let confirmSequence = 0

/** 确认框只在本层的取消和确认按钮之间切换，避免 Tab 落到下层的操作。 */
function focusConfirmButtons(modalClass: string) {
    const modal = document.querySelector<HTMLElement>(`.${modalClass}`)
    const buttons = modal?.querySelectorAll<HTMLButtonElement>('.arco-modal-footer button')
    if (!modal || !buttons?.length) return
    const cancel = buttons[0]
    const confirm = buttons[buttons.length - 1]
    cancel.focus()
    modal.addEventListener('keydown', (event) => {
        if (event.key !== 'Tab') return
        event.preventDefault()
        const next = event.target === cancel ? confirm : cancel
        next.focus()
    })
}

function restoreFocus(trigger: Element | null) {
    // 动画结束时，后续流程可能已经打开了新弹窗或聚焦了输入框。
    if (document.activeElement !== document.body) return
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    if (document.activeElement !== document.body) return
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('.arco-modal'))
    const scope = dialogs.reverse().find((el) => el.getClientRects().length) || document
    const targets = scope.querySelectorAll<HTMLElement>('button:enabled, input:enabled, [tabindex="0"]')
    Array.from(targets)
        .find((el) => el.getClientRects().length)
        ?.focus()
}

export const Dialog = {
    tipSuccess: (msg: string) => {
        Message.success(msg)
    },
    tipError: (msg: string) => {
        if (window.__TEST_MODE__) console.warn('[dialog:tipError]', msg)
        Message.error(msg)
    },
    /** 只有明确确认才返回 true。Promise 以首次回调为准，关闭动画结束时兜底取消。 */
    confirm: (
        content: string,
        title: string | null = null,
        okText: string | null = null,
        cancelText: string | null = null,
    ): Promise<boolean> => {
        title = title || t('common.tip')
        const trigger = document.activeElement
        const modalClass = `link-confirm-${++confirmSequence}`
        return new Promise((resolve) => {
            Modal.confirm({
                title,
                content,
                titleAlign: 'start',
                simple: false,
                width: '25rem',
                modalClass: ['arco-modal-confirm', modalClass],
                bodyStyle: {overflowWrap: 'anywhere'},
                closable: true,
                escToClose: true,
                okText: okText || t('common.confirm'),
                cancelText: cancelText || t('common.cancel'),
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
                onClose: () => {
                    resolve(false)
                    restoreFocus(trigger)
                },
            })
            nextTick(() => focusConfirmButtons(modalClass))
        })
    },
    alertSuccess: (content: string, title: string | null = null): Promise<void> => {
        title = title || t('common.tip')
        return new Promise((resolve) => {
            Modal.confirm({
                title,
                content,
                simple: false,
                width: '25rem',
                onOk: () => {
                    resolve()
                },
                onClose: () => resolve(),
            })
        })
    },
    alertError: (content: string, title: string | null = null): Promise<void> => {
        if (window.__TEST_MODE__) console.warn('[dialog:alertError]', content)
        title = title || t('common.tip')
        return new Promise((resolve) => {
            Modal.confirm({
                title,
                content,
                simple: false,
                width: '25rem',
                onOk: () => {
                    resolve()
                },
                onClose: () => resolve(),
            })
        })
    },
    /** 调用方用返回的句柄关闭本次提示，支持并发操作乱序结束。 */
    loadingOn: (content: string | null = null) =>
        Message.loading({
            content: content || t('common.loadingDots'),
            duration: 0,
        }),
    prompt: (content: string, defaultValue: string = ''): Promise<string | null> => {
        return new Promise((resolve) => {
            let inputValue = defaultValue
            Modal.open({
                title: content,
                simple: false,
                titleAlign: 'start',
                content: () => {
                    return h(Prompt, {
                        value: defaultValue,
                        onChange: (value: string) => {
                            inputValue = value
                        },
                    })
                },
                width: '25rem',
                onOk: () => {
                    resolve(inputValue)
                },
                onCancel: () => resolve(null),
                onClose: () => resolve(null),
            })
        })
    },
}
