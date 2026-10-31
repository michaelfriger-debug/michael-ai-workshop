<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- All mock data lives in src/mocks/ and is imported only from there — so it can be swapped for real VPS API calls in one place.
- App shell (right sidebar on desktop, drawer on mobile) wraps <Outlet /> in __root via components/app/AppShell — one layout for every page.
