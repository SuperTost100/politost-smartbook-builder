// Bugs found by the UX audit of December 2026. Every test runs on the in-browser API mock and overrides only the routes it needs.
import { expect, test, type Route } from '@playwright/test';
import { mockApi } from './mocks';

const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

test.describe('Practice on a phone with a long list', () => {
  test('the editor of a tapped question is in view, not after the 828 questions below it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockApi(page);
    const questions = Array.from({ length: 828 }, (_, i) => ({
      id: `q${i}`, projectId: 'p1', kind: 'exam', origin: 'authentic', resourceId: 'rs2', pageFrom: 1, pageTo: 1, examGroup: `Esame del ${(i % 28) + 1} gennaio 2023`, examDate: null, number: String(i + 1),
      statement: i % 3 ? `Si consideri la funzione $f(x)=\\sqrt{x^2+${i}x}-|x|$. Determinare il dominio, studiare il segno e calcolare i limiti agli estremi del dominio.` : 'Enunciare e dimostrare il teorema di Fermat sui punti di massimo e minimo interni.',
      hint: '', solution: '', difficulty: 'medio', topicIds: ['t2'], chapterId: null, status: 'draft', checks: [], rev: 1, createdAt: ago(900), updatedAt: ago(900),
    }));
    await page.route(/\/api\/projects\/p1\/questions$/, (route) => answer(route, questions));
    await page.goto('/books/p1/practice?tab=exam');
    const item = page.locator('.pr-item').nth(3);
    await item.click();
    const heading = page.locator('.pr-editor h2');
    await expect(heading).toBeFocused();
    // Checked once, as soon as the editor has focus: a smooth scroll over the whole list was still far from it then, and on
    // a phone a touch stops such a scroll halfway down the list.
    expect(await heading.evaluate((h) => { const r = h.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })).toBe(true);
  });
});
