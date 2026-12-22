import type {MirrorToolbarOptions} from '../types/Device'

export const toolbarWidth = 36
export const handleWidth = 16
export const handleLength = 56

type ToolbarOptions = MirrorToolbarOptions & {left: boolean; embedded: boolean; horizontal?: boolean}

// 只使用本地线条图标。独立工具窗禁用脚本和外部资源，嵌入时也不依赖页面图标字体。
const speaker = 'M3 9h4l5-4v14l-5-4H3z'
const icons = {
    collapse: '<path d="m9 6 6 6-6 6"/>',
    expand: '<path d="m15 6-6 6 6 6"/>',
    power: '<path d="M12 2v9M6.5 5.6a9 9 0 1 0 11 0"/>',
    rotate: '<rect x="7" y="4.5" width="10" height="15" rx="2" transform="rotate(-35 12 12)"/><path d="M14 2a9 9 0 0 1 8 8m0-4v4h-4M10 22a9 9 0 0 1-8-8m0 4v-4h4"/>',
    screen_on: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
    screen_off: '<path d="M21 14A9 9 0 0 1 10 3a9.1 9.1 0 1 0 11 11Z"/>',
    volume_up: `<path d="${speaker}M16 12h6m-3-3v6"/>`,
    volume_down: `<path d="${speaker}M16 12h6"/>`,
    volume_mute: `<path d="${speaker}M16 9l6 6m-6 0 6-6"/>`,
    screenshot_copy: '<path d="M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="4"/>',
    record_toggle: '<rect x="2" y="5" width="13" height="14" rx="2"/><path d="m15 10 7-4v12l-7-4z"/>',
    automation: '<path d="m10 4 2.4 6.6L19 13l-6.6 2.4L10 22l-2.4-6.6L1 13l6.6-2.4zM19 2v6m-3-3h6"/>',
    fit: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
    controls: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M8 15.5h8"/>',
    notification: '<path d="M6 10a6 6 0 0 1 12 0q0 4 2 7H4q2-3 2-7Zm4 10q2 2 4 0M12 2v2"/>',
    back: '<path d="M18 4.5v15l-13-7.5Z"/>',
    home: '<circle cx="12" cy="12" r="8"/>',
    recent: '<rect x="4.5" y="4.5" width="15" height="15" rx="2.5"/>',
}
const stop = '<circle cx="12" cy="12" r="9"/><rect x="8" y="8" width="8" height="8" rx="1" fill="currentColor" stroke="none"/>'
type Action = keyof typeof icons

const styles = `<style>
.la-tools {
    container: la-tools / size;
    height: 100%;
    width: ${toolbarWidth}px;
    flex: none;
    background: #252932;
    color: #dce1ea;
    user-select: none;
    -webkit-app-region: no-drag;
}
.la-tools.la-embedded { background: #1f2631; }
.la-tools .la-column, .la-tools .la-actions, .la-tools .la-secondary {
    display: flex;
    flex-direction: column;
    align-items: center;
}
.la-tools .la-column { height: 100%; overflow: auto; }
.la-tools .la-column::-webkit-scrollbar { width: 0; height: 0; }
.la-tools .la-actions { flex: none; margin-block: auto; }
.la-tools .la-secondary { display: contents; }
.la-tools .la-capture { order: 1; }
.la-tools .la-more { order: 2; }
.la-tools .la-group { flex: none; padding: 4px 0; position: relative; }
.la-tools .la-group + .la-group::before, .la-tools .la-capture::before, .la-tools .la-nav::before {
    content: ""; position: absolute; inset: 0 6px auto; height: 1px; background: #ffffff20;
}
.la-tools a {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    flex: none;
    color: inherit;
    border-radius: 5px;
    cursor: pointer;
    outline-offset: -2px;
}
.la-tools svg { width: 20px; height: 20px; pointer-events: none; }
.la-tools .la-toggle { color: #a7b1c2; }
.la-tools.la-left .la-toggle svg { transform: scaleX(-1); }
.la-tools a:hover, .la-tools a:focus-visible { background: #3b465b; color: #8ccaff; }
.la-tools a:focus-visible { outline: 2px solid #8ccaff; }
.la-tools a:active { background: #2a68af; color: white; }
.la-tools a.la-recording { color: #ff7479; background: #f044501e; }
.la-tools a.la-recording:hover { background: #f044503d; }
.la-tools a[href$="/automation"] { color: #9dcbff; }
.la-tools.la-running a[href$="/automation"] { color: #6ddfb6; background: #21453f; }
.la-tools.la-compact { width: ${handleWidth}px; display: grid; align-items: center; background: transparent; }
.la-tools.la-compact a { width: 100%; height: min(${handleLength}px, 100cqh); border-radius: 0 6px 6px 0; }
.la-tools.la-compact.la-left a { border-radius: 6px 0 0 6px; }
.la-tools.la-compact a:not(:hover):not(:active) { background: #252932; }
.la-tools.la-compact svg { width: 16px; }
/* 短窗优先保留收起、截图、录制、自动化和三项导航。中间一列独立滚动。 */
@container la-tools (height < 584px) {
    .la-tools .la-actions { width: 100%; flex: 1; min-height: 104px; }
    .la-tools.la-automation .la-actions { min-height: 136px; }
    .la-tools .la-secondary {
        display: flex; width: 100%; flex: 1; min-height: 32px;
        overflow-y: auto; overscroll-behavior: contain; scroll-snap-type: y proximity;
    }
    .la-tools .la-secondary a { scroll-snap-align: start; }
    .la-tools .la-secondary .la-group:first-child { margin-top: auto; }
    .la-tools .la-secondary .la-group:last-child { margin-bottom: auto; }
    .la-tools .la-secondary::-webkit-scrollbar { width: 2px; }
    .la-tools .la-secondary::-webkit-scrollbar-thumb { background: #78849a; }
    .la-tools .la-capture { order: -1; }
}
@container la-tools (height < 272px) {
    .la-tools a { height: 28px; }
    .la-tools .la-actions { min-height: 92px; }
    .la-tools.la-automation .la-actions { min-height: 120px; }
    .la-tools .la-secondary { min-height: 28px; }
}
@container la-tools (height < 240px) {
    .la-tools.la-automation a { height: 24px; }
    .la-tools.la-automation .la-actions { min-height: 104px; }
    .la-tools.la-automation .la-secondary { min-height: 24px; }
}
/* 横屏按可见宽度平分按钮，五组各留 8px。仅独立窗允许横排。 */
.la-tools.la-row { width: 100%; height: ${toolbarWidth}px; }
.la-tools.la-row.la-compact { height: ${handleWidth}px; }
.la-tools.la-row .la-column, .la-tools.la-row .la-actions, .la-tools.la-row .la-group {
    display: flex; flex-direction: row; align-items: center;
}
.la-tools.la-row .la-actions { width: auto; flex: none; min-height: 0; margin: 0 auto; }
.la-tools.la-row .la-secondary { display: contents; }
.la-tools.la-row .la-capture { order: 1; }
.la-tools.la-row .la-group { padding: 0 4px; }
.la-tools.la-row .la-group::before { inset: 6px auto 6px 0; width: 1px; height: auto; }
.la-tools.la-row a { width: clamp(24px, calc((100cqw - 40px) / 17), 32px); height: 32px; }
.la-tools.la-row.la-single a { width: 32px; }
.la-tools.la-row .la-toggle svg { transform: rotate(90deg); }
.la-tools.la-row.la-left .la-toggle svg { transform: rotate(-90deg); }
.la-tools.la-row.la-compact a { width: 100%; height: 100%; border-radius: 0 0 6px 6px; }
.la-tools.la-row.la-compact.la-left a { border-radius: 6px 6px 0 0; }
.la-tools.la-row.la-compact svg { height: 16px; }
</style>`

function attribute(value: string) {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 只允许固定动作 ID 进入导航地址。传入的名称和生效按键仅用于按钮提示和无障碍标签。 */
export function toolbarHtml(options: ToolbarOptions): string {
    const {labels, collapsed, left, recording, embedded, nativeActions} = options
    function button(action: Action) {
        if (!labels[action]) return ''
        const label = attribute(labels[action])
        const isStop = action === 'record_toggle' && recording
        const toggle = action === 'collapse' || action === 'expand'
        const style = toggle ? 'la-toggle' : isStop ? 'la-recording' : ''
        return `<a class="${style}" href="https://mirror.invalid/tool/${action}" draggable="false" title="${label}" aria-label="${label}">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${isStop ? stop : icons[action]}</svg>
        </a>`
    }

    function group(actions: Action[], name = '') {
        const buttons = actions.map(button).join('')
        return buttons ? `<div class="la-group ${name}">${buttons}</div>` : ''
    }

    const side = [
        left && 'la-left', options.horizontal && 'la-row', labels.automation && 'la-automation',
        options.automationRunning && 'la-running',
        !nativeActions && !embedded && !collapsed && 'la-single',
    ].filter(Boolean).join(' ')
    if (collapsed) return `${styles}<div class="la-tools la-compact ${side}">${button('expand')}</div>`

    const power = group(nativeActions ? ['power', 'rotate', 'screen_on', 'screen_off'] : ['power'])
    const volume = group(['volume_up', 'volume_down', 'volume_mute'])
    const capture = group(['screenshot_copy', 'record_toggle', 'automation'], 'la-capture')
    const more = group(nativeActions ? ['fit', 'controls', 'notification'] : ['controls', 'notification'], 'la-more')
    const navigation = group(['back', 'home', 'recent'], 'la-nav')
    return `${styles}<div class="la-tools ${side} ${embedded ? 'la-embedded' : ''}">
        <div class="la-column">
            ${button('collapse')}
            <div class="la-actions">
                <div class="la-secondary">${power}${volume}${more}</div>
                ${capture}
            </div>
            ${navigation}
        </div>
    </div>`
}
