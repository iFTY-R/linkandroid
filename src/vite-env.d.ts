/// <reference types="vite/client" />
/// <reference types="unplugin-icons/types/vue3" />
import type {Dialog} from './lib/dialog'
import type {Router} from 'vue-router'

declare module '*.vue' {
    import type {DefineComponent} from 'vue'
    const component: DefineComponent<{}, {}, any>
    export default component
}

declare module '*?raw' {
    const content: string
    export default content
}

declare module '@vue/runtime-core' {
    interface ComponentCustomProperties {
        $router: Router
        $dialog: Dialog
        $t: typeof import('vue-i18n').GlobalTranslate
    }
}
