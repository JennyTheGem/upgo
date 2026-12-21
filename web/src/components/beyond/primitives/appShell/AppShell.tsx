import {
    cloneElement,
    isValidElement,
    useId,
    useRef,
    useState,
    type ComponentProps,
    type CSSProperties,
    type ReactElement,
    type ReactNode,
    type Ref,
} from "react";

import { MenuGlyph, SidebarGlyph } from "../../icon/statusGlyphs";
import { BREAKPOINTS, useMedia } from "../../media/useBreakpoint";
import Button from "../button/Button";
import Sheet from "../sheet/Sheet";
import Sidebar, { type SidebarProps } from "../sidebar/Sidebar";
import { useCollapse } from "../sidebar/useCollapse";
import StickyBar from "../stickyBar/StickyBar";
import { cx } from "../../utils";
import "./appShell.css";

export const APP_SHELL_LABELS = {
    skip: "Skip to content",
    /** The button that opens the sidebar drawer on a narrow screen. */
    menu: "Open menu",
    /** Names the aside, and titles its sheet on a narrow screen. */
    aside: "Details",
    showAside: "Show details",
    hideAside: "Hide details",
};

export type AppShellLabels = typeof APP_SHELL_LABELS;

/** The media query a `<Sidebar drawerBelow>` uses, so the shell and the sidebar switch on the same frame. */
const below = (px: number | false) => `(max-width: ${(px || 0) - 0.02}px)`;

/** A slot counts once it holds something, so `aside={selected && <Details />}` draws no empty column. */
const given = (node: ReactNode) => node !== undefined && node !== null && node !== false;

export type AppShellProps = {
    /** A `<Sidebar>`. The shell pins it beside the page and, below `drawerBelow`, opens its drawer from the top bar. Any other node stays a column. */
    sidebar?: ReactNode;
    /** The top bar's content, such as a title, a search field and actions. It sticks over the page and gains a surface once content scrolls under it. */
    header?: ReactNode;
    /** A panel on the far side, such as details of the selected item. A button at the end of the top bar shows and hides it. */
    aside?: ReactNode;
    /** The aside column is shown. Below `asideBelow` the aside is a sheet instead, shut until the button opens it. */
    asideOpen?: boolean;
    defaultAsideOpen?: boolean;
    onAsideOpenChange?: (open: boolean) => void;
    /** The aside column's width in px. */
    asideWidth?: number;
    /** Below this viewport width in px the sidebar is a drawer. false keeps it a column. Defaults to the Sidebar's own `drawerBelow`, else 641. */
    drawerBelow?: number | false;
    /** Below this viewport width in px the aside is a sheet. false keeps it a column. */
    asideBelow?: number | false;
    /** Fills and scrolls its own box instead of the page, for a preview or an app inside a frame. The parent needs a height; notch insets are left out. */
    contained?: boolean;
    /** The page. */
    children?: ReactNode;
    /** Every visible and announced string. */
    labels?: Partial<AppShellLabels>;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children">;

/** The frame of an app: a skip link, a sidebar, a sticky top bar over the page, and an optional aside. On a narrow screen the sidebar and aside become sheets. */
export default function AppShell({
    sidebar,
    header,
    aside,
    asideOpen: asideOpenProp,
    defaultAsideOpen = true,
    onAsideOpenChange,
    asideWidth = 320,
    drawerBelow: drawerBelowProp,
    asideBelow = BREAKPOINTS.desktop,
    contained = false,
    children,
    labels: labelsProp,
    className,
    style,
    ref,
    ...rest
}: AppShellProps) {
    const labels = { ...APP_SHELL_LABELS, ...labelsProp };
    const uid = useId();
    const mainId = `${uid}main`;
    const asideId = `${uid}aside`;
    const main = useRef<HTMLElement>(null);

    const isSidebar = isValidElement(sidebar) && sidebar.type === Sidebar;
    // The sidebar's own open, onOpenChange and drawerBelow still work: the shell only takes over the button.
    const own = isSidebar ? (sidebar as ReactElement<SidebarProps>).props : undefined;
    const drawerBelow = drawerBelowProp ?? own?.drawerBelow ?? BREAKPOINTS.tablet;
    const drawer = useMedia(below(drawerBelow)) && drawerBelow !== false && isSidebar;
    const [menuOpen, setMenuOpen] = useState(false);

    const asideSheet = useMedia(below(asideBelow)) && asideBelow !== false;
    const [ownAside, setOwnAside] = useState(defaultAsideOpen);
    const asideOpen = asideOpenProp ?? ownAside;
    const [sheetOpen, setSheetOpen] = useState(false);
    // A change of layout shuts the sheet, so it does not spring open on the next narrow screen.
    const [layout, setLayout] = useState(asideSheet);
    if (layout !== asideSheet) {
        setLayout(asideSheet);
        setSheetOpen(false);
    }

    const hasAside = given(aside);
    const asideShown = asideSheet ? sheetOpen : asideOpen;
    const toggleAside = () => {
        if (asideSheet) return setSheetOpen(!sheetOpen);
        setOwnAside(!asideOpen);
        onAsideOpenChange?.(!asideOpen);
    };

    const menuShown = own?.open ?? menuOpen;
    const setMenu = (open: boolean) => {
        setMenuOpen(open);
        own?.onOpenChange?.(open);
    };
    const nav = isSidebar
        ? cloneElement(sidebar as ReactElement<SidebarProps>, { drawerBelow, trigger: false, open: menuShown, onOpenChange: setMenu })
        : sidebar;

    const bar = given(header) || drawer || hasAside;

    return (
        <div
            {...rest}
            ref={ref}
            data-drawer={drawer || undefined}
            className={cx("beyAppShell", "outfit", contained && "beyAppShell--contained", className)}
            style={{ "--bey-app-shell-aside": `${asideWidth}px`, ...style } as CSSProperties}
        >
            <Button
                asChild
                tone="primary"
                className="beyAppShell__skip"
                onClick={(event) => {
                    // Focus, not the hash: the URL stays the app's.
                    event.preventDefault();
                    main.current?.focus();
                }}
            >
                <a href={`#${mainId}`}>{labels.skip}</a>
            </Button>
            {given(sidebar) && <div className="beyAppShell__side">{nav}</div>}
            <div className="beyAppShell__column">
                {bar && (
                    <StickyBar className="beyAppShell__bar" safeArea={drawer}>
                        {drawer && (
                            <Button
                                tone="ghost"
                                shape="square"
                                icon={<MenuGlyph />}
                                label={labels.menu}
                                aria-haspopup="dialog"
                                aria-expanded={menuShown}
                                onClick={() => setMenu(true)}
                            />
                        )}
                        <div className="beyAppShell__header">{header}</div>
                        {hasAside && (
                            <Button
                                tone="ghost"
                                shape="square"
                                icon={<span className="beyAppShell__asideGlyph"><SidebarGlyph /></span>}
                                label={asideShown ? labels.hideAside : labels.showAside}
                                aria-haspopup={asideSheet ? "dialog" : undefined}
                                aria-expanded={asideShown}
                                aria-controls={asideSheet ? undefined : asideId}
                                onClick={toggleAside}
                            />
                        )}
                    </StickyBar>
                )}
                <main ref={main} id={mainId} tabIndex={-1} className="beyAppShell__main">
                    {children}
                </main>
            </div>
            {hasAside && !asideSheet && (
                <AsideColumn id={asideId} label={labels.aside} open={asideOpen}>{aside}</AsideColumn>
            )}
            {hasAside && asideSheet && (
                <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} side="right" title={labels.aside}>
                    {aside}
                </Sheet>
            )}
        </div>
    );
}

/** Its own component, so the fold starts fresh each time the column comes back from the sheet. */
function AsideColumn({ id, label, open, children }: { id: string; label: string; open: boolean; children: ReactNode }) {
    const column = useRef<HTMLElement>(null);
    const startHidden = useCollapse(column, open, "width");
    return (
        <aside ref={column} id={id} aria-label={label} hidden={startHidden} className="beyAppShell__aside">
            <div className="beyAppShell__asideInner">
                <div className="beyAppShell__asidePanel ui-content-container">{children}</div>
            </div>
        </aside>
    );
}
