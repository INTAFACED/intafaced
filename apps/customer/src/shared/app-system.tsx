/*
 * The APP design system for a customer screen: its tokens and parts. lit.css and the faces (lit/fonts.css) are loaded
 * by app/lit-look-styles.ts, so the --lit- roles the tokens read resolve. A screen wraps itself in <AppScope>.
 */
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-money.css';

export { AppScope } from '@intafaced/ui/app';
