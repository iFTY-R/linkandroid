// Windows IME 的候选窗口必须知道投屏内容区中的插入点。
#include <SDL3/SDL.h>
#include <commctrl.h>
#include <imm.h>
#include "shortcut_mod.h"

enum { LA_IME_COMMIT = SC_EVENT_DISCONNECTED_TIMEOUT + 1 };

struct la_ime {
    SDL_Window *window;
    HWND hwnd;
    WCHAR high_surrogate;
    float x;
    float y;
};

static void
la_ime_update_area(struct la_ime *ime) {
    int width, height;
    if (!SDL_GetWindowSize(ime->window, &width, &height)
            || width <= 0 || height <= 0) {
        return;
    }
    int line = SDL_min(height, SDL_max(24, height / 45));
    SDL_Rect area = {
        .x = SDL_clamp((int) (ime->x * width), 0, SDL_max(0, width - 4 * line)),
        .y = SDL_clamp((int) (ime->y * height) - line / 2, 0, height - line),
        .h = line,
    };
    area.w = width - area.x;
    SDL_SetTextInputArea(ime->window, &area, 0);
}

// 与点击、退格等操作共用事件队列，成功入队后转交主循环释放。
static bool
la_ime_enqueue(const WCHAR *result) {
    char *text = sc_str_from_wchars(result);
    if (!text || !sc_push_event_with_data(LA_IME_COMMIT, text)) {
        free(text);
        return false;
    }
    return true;
}

// 只取系统已经确认的整个词组。组词中的拼音、选词键和取消均由系统处理。
static bool
la_ime_result(HWND hwnd) {
    HIMC context = ImmGetContext(hwnd);
    if (!context) {
        return false;
    }
    bool queued = false;
    LONG size = ImmGetCompositionStringW(context, GCS_RESULTSTR, NULL, 0);
    if (size > 0 && size <= SC_CONTROL_MSG_CLIPBOARD_TEXT_MAX_LENGTH) {
        WCHAR *wide = malloc(size + sizeof(WCHAR));
        if (wide && ImmGetCompositionStringW(context, GCS_RESULTSTR, wide, size) == size) {
            wide[size / sizeof(WCHAR)] = 0;
            queued = la_ime_enqueue(wide);
        }
        free(wide);
    }
    ImmReleaseContext(hwnd, context);
    return queued;
}

static LRESULT CALLBACK
la_ime_proc(HWND hwnd, UINT msg, WPARAM key, LPARAM flags, UINT_PTR id, DWORD_PTR data) {
    struct la_ime *ime = (struct la_ime *) data;
    if (msg == WM_KILLFOCUS) {
        ime->high_surrogate = 0;
    } else if (msg == WM_IME_STARTCOMPOSITION) {
        la_ime_update_area(ime);
    } else if (msg == WM_IME_COMPOSITION && (flags & GCS_RESULTSTR)
               && GetFocus() == hwnd && la_ime_result(hwnd)) {
        // 防止默认窗口过程再把已收取的结果拆成 WM_CHAR，保留同条消息中的新组词。
        flags &= ~(GCS_RESULTSTR | GCS_RESULTCLAUSE | GCS_RESULTREADSTR | GCS_RESULTREADCLAUSE);
        if (!flags) {
            return 0;
        }
    } else if (msg == WM_CHAR && key >= 128 && GetFocus() == hwnd) {
        // 兼容只发送 WM_CHAR 的输入法以及 UTF-16 代理对。
        if (IS_HIGH_SURROGATE(key)) {
            ime->high_surrogate = key;
            return 0;
        }
        WCHAR pair[] = {ime->high_surrogate, key, 0};
        ime->high_surrogate = 0;
        if (IS_LOW_SURROGATE(key)) {
            if (pair[0]) {
                la_ime_enqueue(pair);
            }
        } else {
            la_ime_enqueue(pair + 1);
        }
        return 0;
    }
    return DefSubclassProc(hwnd, msg, key, flags);
}

static void
la_ime_init(struct la_ime *ime, SDL_Window *window) {
    ime->window = window;
    ime->hwnd = SDL_GetPointerProperty(SDL_GetWindowProperties(window),
                                       SDL_PROP_WINDOW_WIN32_HWND_POINTER, NULL);
    if (!SetWindowSubclass(ime->hwnd, la_ime_proc, 1, (DWORD_PTR) ime)) {
        LOGW("Could not attach Windows IME");
    }
    ime->x = .1f;
    ime->y = .1f;
    la_ime_update_area(ime);
}

static bool
la_ime_handle(struct la_ime *ime, struct sc_screen *screen, const SDL_Event *event) {
    if (event->type == LA_IME_COMMIT) {
        char *text = event->user.data1;
        if (*text && strlen(text) <= SC_CONTROL_MSG_CLIPBOARD_TEXT_MAX_LENGTH
                && !screen->paused && !screen->im.disconnected && GetFocus() == ime->hwnd
                && !sc_shortcut_mods_is_shortcut_mod(screen->im.sdl_shortcut_mods,
                                                    sc_sdl_mod_normalize(SDL_GetModState()))) {
            // -1 标记临时输入。设备端同步粘贴后恢复剪贴板，常规复制粘贴保留原协议。
            struct sc_control_msg msg = {
                .type = SC_CONTROL_MSG_TYPE_SET_CLIPBOARD,
                .set_clipboard = {.sequence = UINT64_MAX, .paste = true, .text = text},
            };
            if (sc_controller_push_msg(screen->controller, &msg)) {
                return true;
            }
            LOGW("Could not queue Windows IME commit");
        }
        free(text);
        return true;
    }
    if (event->type == SDL_EVENT_MOUSE_BUTTON_DOWN
            && event->button.button == SDL_BUTTON_LEFT) {
        int width, height;
        if (SDL_GetWindowSize(ime->window, &width, &height)
                && width > 0 && height > 0) {
            ime->x = SDL_clamp(event->button.x / width, 0.f, 1.f);
            ime->y = SDL_clamp(event->button.y / height, 0.f, 1.f);
            la_ime_update_area(ime);
        }
    } else if (event->type == SDL_EVENT_WINDOW_RESIZED
            || event->type == SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED
            || event->type == SDL_EVENT_WINDOW_DISPLAY_SCALE_CHANGED
            || event->type == SDL_EVENT_WINDOW_FOCUS_GAINED) {
        la_ime_update_area(ime);
    }
    return false;
}

static void
la_ime_destroy(struct la_ime *ime) {
    if (ime->window) {
        RemoveWindowSubclass(ime->hwnd, la_ime_proc, 1);
        SDL_Event event;
        while (sc_dequeue_event(LA_IME_COMMIT, &event)) {
            free(event.user.data1);
        }
    }
}
