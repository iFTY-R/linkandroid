<script setup lang="ts">
import {nextTick, ref} from 'vue'

const visible = ref(false)
const trigger = ref<HTMLElement>()
const panel = ref<HTMLElement>()

// Arco 菜单传送到 body。只查询本实例的选项，避免多张设备卡片相互抢焦点。
const moveFocus = async (step: number) => {
    visible.value = true
    await nextTick()
    const items = panel.value?.querySelectorAll<HTMLElement>(
        '.arco-dropdown-option:not(.arco-dropdown-option-disabled)',
    )
    if (!items?.length || !visible.value) return
    const index = Array.from(items).findIndex((item) => item === document.activeElement)
    const position = index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length
    const item = items[position]
    item.tabIndex = -1
    item.focus()
}

const handleKeydown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' || event.key === 'Tab') {
        if (!visible.value) return
        visible.value = false
        trigger.value?.querySelector('button')?.focus()
        if (event.key === 'Escape') event.stopPropagation()
        return
    }
    if (!['ArrowUp', 'ArrowDown', 'Enter', ' '].includes(event.key)) return
    event.preventDefault()
    const target = event.target
    if (
        (event.key === 'Enter' || event.key === ' ') &&
        target instanceof HTMLElement &&
        panel.value?.contains(target)
    ) {
        // 在打开下一层弹窗前归还焦点，便于关闭时回到原设备。
        trigger.value?.querySelector('button')?.focus()
        target.click()
        return
    }
    moveFocus(event.key === 'ArrowUp' ? -1 : 1)
}
</script>

<template>
    <a-dropdown v-model:popup-visible="visible">
        <span ref="trigger" class="inline-flex" @keydown="handleKeydown">
            <slot />
        </span>
        <template #content>
            <div ref="panel" class="device-menu-options" @keydown="handleKeydown">
                <slot name="content" />
            </div>
        </template>
    </a-dropdown>
</template>

<style scoped>
.device-menu-options :deep(.arco-dropdown-option:focus-visible) {
    outline: 2px solid var(--color-primary);
    outline-offset: -2px;
}
</style>
