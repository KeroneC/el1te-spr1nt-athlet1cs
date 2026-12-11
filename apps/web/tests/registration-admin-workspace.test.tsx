import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RegistrationWorkspace, type RegistrationOverview } from "@/components/admin/registration-workspace";
import { RegistrationStaffTools } from "@/components/admin/registration-staff-tools";
import { applicationReviewName, RegistrationReviewDetails, type RegistrationReviewDetailsRecord } from "@/components/admin/registration-review-details";

const overview: RegistrationOverview = { seasons: [], counts: [], closeoutEligibleYears: [] };
const currentSeason: RegistrationOverview["seasons"][number] = {
  year: 2027, revision: "test-revision", title: "Test season", openingDate: "2026-11-27", endDate: "2027-06-30",
  firstPracticeDate: "2027-02-06", practiceLocation: "Test track", practiceSchedule: "Saturdays", fees: "None",
  replyWindow: "Within a week", paperworkEmail: "paperwork@example.test", paperworkHandoff: "At practice",
  reviewOwner: "Staff member", retentionOwner: "Staff member", isOpen: false, purgedAtUtc: null,
  availability: { publicState: "Closed", openingBlockedReason: null }
};
const completeApplication: RegistrationReviewDetailsRecord = {
  kind: "Application", athleteFirstName: "Casey", athleteLastName: "Test", dateOfBirth: "2021-02-06",
  schoolGrade: "K", schoolDistrict: "Example district", gender: "Prefer not to answer", guardianName: "Jordan Test",
  guardianEmail: "guardian@example.test", guardianPhone: "+15550101010", streetAddress: "15 Test Lane",
  addressLine2: "Unit 2", city: "Sampletown", state: "PA", postalCode: "12345", secondaryGuardianName: "Sam Test",
  secondaryGuardianEmail: "second@example.test", secondaryGuardianPhone: "+15550101011",
  emergencyContactName: "Avery Test", emergencyContactPhone: "+15550101012", emergencyContactRelationship: "Aunt",
  availability: "Yes", experience: "School track", priorClub: "No"
};

describe("registration staff workspace", () => {
  it("keeps the workspace navigation on Tools with a current marker and direct Inbox and Settings links", () => {
    const markup = renderToStaticMarkup(<RegistrationStaffTools initial={{
      allowed: true, canManage: false, activeYear: 2027, emailEnabled: false, exportEnabled: false
    }} />);
    const nav = markup.match(/<nav[^>]*aria-label="Registration workspace"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(nav).toMatch(/<a(?=[^>]*aria-label="Inbox")(?=[^>]*href="\/admin\/registration")[^>]*>/);
    expect(nav).toMatch(/<a(?=[^>]*aria-label="Member tools")(?=[^>]*aria-current="page")[^>]*>/);
    expect(nav).toContain('href="/admin/registration?view=settings"');
  });

  it("opens Settings and keeps the roster reachable in Tools without granting email or export permissions", () => {
    const markup = renderToStaticMarkup(<RegistrationWorkspace initial={{ ...overview, seasons: [currentSeason] }} canCloseout={false} startInSettings />);
    expect(markup).toContain("Intake status");
    expect(markup).toMatch(/<button(?=[^>]*aria-label="Season Settings")(?=[^>]*aria-pressed="true")[^>]*>/);
    expect(markup).toContain('aria-label="Member tools"');
    const tools = renderToStaticMarkup(<RegistrationStaffTools initial={{
      allowed: false, canManage: false, activeYear: 2027, emailEnabled: true, exportEnabled: true
    }} />);
    expect(tools).toContain('href="/admin/club-roster"');
    expect(tools).not.toContain("Preview email and audience");
    expect(tools).not.toContain("AAU athlete exports");
  });

  it("explains when first practice is required without asking for age groups", () => {
    const markup = renderToStaticMarkup(<RegistrationWorkspace initial={overview} canCloseout={true} />);
    expect(markup).toContain("First practice date (Eastern)");
    expect(markup).toContain('aria-describedby="firstPracticeDate-hint"');
    expect(markup).toMatch(/<input(?=[^>]*\bname="firstPracticeDate")(?=[^>]*\btype="date")[^>]*>/);
    expect(markup).toMatch(/<input(?=[^>]*\bname="firstPracticeDate")(?=[^>]*\bvalue="2027-02-07")[^>]*>/);
    expect(markup).toContain("Published date for 2027: Sunday, February 7, 2027.");
    expect(markup).toContain("Required before opening.");
    expect(markup).not.toContain('name="ageGroups"');
    expect(markup).toContain("Robert Morris University (RMU) facilities on Neville Island");
    expect(markup).toContain("usually 6–8 p.m.");
    expect(markup).toContain("Tuition");
    expect(markup).toContain("We’ll share tuition details when we follow up with your family.");
  });

  it("allows staff to leave the season end date blank", () => {
    const markup = renderToStaticMarkup(<RegistrationWorkspace initial={overview} canCloseout={true} />);
    const endInput = markup.match(/<input(?=[^>]*\bname="endDate")[^>]*>/)?.[0];
    expect(endInput).toContain('type="date"');
    expect(endInput).not.toContain("required");
    expect(markup).toContain("Staff must close intake manually");
  });

  it("omits age filters and expanded fields from the review queue", () => {
    const markup = renderToStaticMarkup(<RegistrationWorkspace initial={{ ...overview, seasons: [currentSeason] }} canCloseout={false} />);
    expect(markup).toContain("New Applications");
    expect(markup).toContain("Search name, email, or reference");
    expect(markup).toContain("Transfer review");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toMatch(/id="registration-filter-options"[^>]+hidden/);
    expect(markup).toContain("Application queue");
    const views = markup.match(/<nav[^>]*aria-label="Application queue"[\s\S]*?<\/nav>/)?.[0];
    for (const label of ["All active", "New", "Needs follow-up", "Awaiting family", "Interested", "Enrolled", "Not this season", "Archive"]) expect(views).toContain(label);
    expect(views).not.toMatch(/Waitlisted|Paperwork received|Not interested/);
    expect(markup).toContain('for="application-queue-view"');
    expect(markup).toContain('<optgroup label="Previously closed"><option value="Closed">Archive</option></optgroup>');
    expect(markup).not.toContain("Age group");
    expect(markup).not.toMatch(/Date of birth|School district|Household address|Emergency contact/);
  });

  it("renders the expanded values only in the opened application detail", () => {
    const markup = renderToStaticMarkup(<RegistrationReviewDetails detail={completeApplication} />);
    expect(applicationReviewName(completeApplication)).toBe("Casey Test");
    for (const text of ["Casey Test", "2021-02-06", "Example district", "Prefer not to answer", "+15550101010", "15 Test Lane",
      "Unit 2", "Sampletown, PA 12345", "second@example.test", "Avery Test", "+15550101012", "Aunt", "School track"]) {
      expect(markup).toContain(text);
    }
    expect(markup).not.toContain("Age group (legacy)");
    const returning = { ...completeApplication, kind: "Returning" } as const;
    expect(applicationReviewName(returning)).toBe("Casey");
    const returningMarkup = renderToStaticMarkup(<RegistrationReviewDetails detail={returning} />);
    expect(returningMarkup).toContain("guardian@example.test");
    expect(returningMarkup).not.toMatch(/Casey Test|2021-02-06|Example district|15 Test Lane|second@example\.test|Avery Test/);
  });

  it("keeps the historical age group readable without inventing fields that were not collected", () => {
    const markup = renderToStaticMarkup(<RegistrationReviewDetails detail={{ kind: "Application", athleteFirstName: "Older",
      guardianEmail: "guardian@example.test", ageGroup: "12U" }} />);
    expect(markup).toContain("Age group (legacy)");
    expect(markup).toContain("12U");
    expect(markup).toContain("Not collected on this record.");
    expect(markup).not.toMatch(/Date of birth|Legal name|Household address/);
  });
});
