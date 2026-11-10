# CRIB Design System

CRIB is a direct rental marketplace: renters discover homes, contact landlords, and arrange viewings without agent fees. This document adapts the supplied Functional Architectural Spaces (Aura) notes to the existing CRIB product and frontend. Product language, page hierarchy, and workflows come from the project brief and remain authoritative; the Aura notes guide visual styling only.

## Visual direction

Give the marketplace a fresh, welcoming feel with a deep green anchor, lively mid-green actions, and bright white surfaces on a soft green-tinted canvas. The landing page should quickly communicate the direct connection between landlords and tenants, make the absence of agent fees clear, and bring search controls forward. Keep property imagery and listing information prominent. Preserve the current page flow: discovery, property detail, sign-in, account dashboard, property publishing, and messaging.

## Color tokens

| Token | Value | Use |
| --- | --- | --- |
| `--key` | `#1F7A55` | Main actions, selected emphasis |
| `--accent` | `#2D966A` | Hover and secondary green emphasis |
| `--ink` | `#12372B` | Navigation, high-emphasis text, sent messages |
| `--bg` | `#F5F8F5` | Page background |
| `--card` | `#FFFFFF` | Cards, panels, fields |
| `--text` | `#172B22` | Default text |
| `--mut` | `#53665C` | Supporting text and metadata |
| `--line` | `#DCE7DF` | Borders and dividers |
| `--ok` | `#176344` | Verified and available status |
| `--danger` | `#9B1C10` | Destructive actions and errors |

Use green for actionable emphasis, not large blocks of body copy. Keep text and surface roles distinct. Success and danger colors supplement the core palette for status clarity. Use pale green fields and badges to support the white surfaces.

## Typography

- Use **Inter** for headings, body copy, controls, and prices. Display headings are 64px at 500 weight with a 1.04 line height on wide screens, scaling down fluidly on narrow screens. Body copy is 16px/1.6 at regular weight; lead copy may rise to 18px.
- Use **JetBrains Mono** for compact labels and technical metadata when appropriate. Existing status labels may remain in the body face where readability benefits.
- Keep heading tracking neutral. Use a restrained weight hierarchy rather than decorative display faces.
- Include system sans-serif fallbacks so the UI remains readable if remote fonts are unavailable.

## Layout and spacing

- Base spacing unit: **8px**. Common gaps: 8px for tight control groups, 16px for form and content groups, 24px for card padding, and 80px for major desktop section breaks where the page structure supports them.
- Center primary content in a readable max-width near 1180px. The landing hero pairs the direct-rental promise with a simple home illustration, then places search filters in a prominent white surface above the responsive listing grid.
- Listing cards use a 4:3 media area, concise property facts, and clear rent emphasis. Property detail keeps photos and description alongside the contact panel on wide screens, then stacks on mobile.
- Keep forms narrow and readable. Allow filters and inline field groups to wrap naturally on small screens.
- The navigation uses a deep green surface with light links and a bright green brand accent. Ensure all routes remain usable at mobile widths.

## Shapes and surfaces

- Cards and controls use a **7px** radius. Pills use a fully rounded radius.
- Cards and panels are white with a subtle `#E5E7EB` border. Avoid heavy shadows; use a light lift only on hover when it improves affordance.
- Inputs have clear borders, comfortable padding, and visible focus rings. Buttons use the primary green for the main action and outlined transparent styling for secondary actions. Destructive actions retain a pale red background and dark red text.
- Tags remain compact pills. Verified status uses the success token; neutral listing states use pale green or gray.
- Message bubbles distinguish the current user with ink and white text; other messages sit on a quiet neutral surface.

## Motion and interaction

- Use restrained transitions (roughly 160–220ms) for border, color, and small elevation changes. Listing cards may rise by 2px on hover.
- Use a brief fade-and-rise reveal for page content and a small stagger for listing cards when content first appears. Keep movement secondary to browsing and reading.
- Preserve immediate feedback for filters, buttons, and navigation. Do not delay or alter existing interactions to accommodate animation.
- Respect `prefers-reduced-motion: reduce` by removing nonessential animation and transitions.
- Keep keyboard focus visible with a 3px light green outline and sufficient offset.
- Add subtle hover feedback to listing cards, profile cards, review cards, navigation chips, and dashboard rows. Keep touch devices free of hover-only behavior and retain a clear focus state for keyboard users.

## Messaging

The conversation area uses the supplied Quantum Data Synchronization notes as a focused visual treatment: `#0B0E14` page surface, `#18181B` conversation list, `#27272A` separators, `#FFFFFF` text, `#A1A1AA` secondary text, and `#4ADE80` active actions. Keep the rest of CRIB in its green and white marketplace palette. Use a rounded two-column inbox on desktop, with a conversation list, clear contact and listing context, distinct incoming and outgoing bubbles, and a persistent composer. On narrow screens show either the conversation list or the selected chat with a clear way back.

## Account profile

Authenticated navigation includes a compact avatar, account name, and explicit **Landlord** or **Tenant** label on every page. The profile screen shows the account's name, email, phone, account type, and member-since date, followed by role-specific guidance. Keep profile information on white and pale green surfaces, with the established CRIB green accent.

Public landlord profiles are distinct from tenant profiles. They show the landlord's CRIB verification state, average tenant rating, review count, and written reviews. Only tenants with an existing conversation about one of the landlord's listings can submit or update one review. Keep tenant contact details private; public review cards identify reviewers as CRIB tenants.

## Responsive and accessibility rules

- Reduce display type and outer gutters on narrow viewports; stack the hero and detail layouts, use two-column search fields when space allows, and allow navigation controls to wrap or remain comfortably tappable.
- Let forms and grids shrink without causing horizontal scrolling. Keep buttons and links easy to tap, and move the chat list and conversation between single-column views on small screens.
- Do not rely on color alone to convey status. Maintain clear text labels, semantic controls, and readable contrast.
- Keep interactive targets comfortably sized and preserve visible keyboard focus.

## Scope

This design system governs the appearance of the existing frontend. Changes to API behavior, authentication, routing, database structures, listing data, and user workflows are outside the visual redesign scope.
