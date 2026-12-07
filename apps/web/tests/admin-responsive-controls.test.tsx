import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContactButtons } from "@/components/admin/contact-buttons";
import { ListFilters } from "@/components/admin/list-filters";

describe("responsive staff controls", () => {
  it("groups both contact actions and keeps the original address visible", () => {
    const html = renderToStaticMarkup(<ContactButtons email="family+team@example.test" phone="+1 (555) 010-0123" />);
    expect(html).toContain('role="group" aria-label="Contact actions"');
    expect(html).toContain('href="tel:+15550100123"');
    expect(html).toContain('href="mailto:family%2Bteam%40example.test"');
    expect(html).toContain("family+team@example.test");
    expect(renderToStaticMarkup(<ContactButtons email="family@example.test" />)).not.toContain("tel:");
  });
  it.each([true, false])("uses the same form for both screen sizes (filtered: %s)", active => {
    const html = renderToStaticMarkup(<ListFilters active={active}><input name="search" /></ListFilters>);
    expect(html.match(/name="search"/g)).toHaveLength(1);
    expect(html).toContain(`aria-expanded="${active}"`);
    const target = html.match(/aria-controls="([^"]+)"/)?.[1];
    expect(target).toBeTruthy();
    expect(html).toContain(`<form id="${target}"`);
  });
});
