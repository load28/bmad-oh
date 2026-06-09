import type { Issue } from "../github/client";

export interface QuestionOption { label: string; value: string; }

export function issueMultiSelectBlocks(issues: Issue[]) {
  return [
    { type: "section", text: { type: "mrkdwn", text: "*PR로 만들 이슈를 선택하세요* (0개면 직접 변경)" } },
    {
      type: "actions",
      elements: [{
        type: "multi_static_select",
        action_id: "issue_multi_select",
        placeholder: { type: "plain_text", text: "이슈 선택" },
        options: issues.map((i) => ({
          text: { type: "plain_text", text: `#${i.number} ${i.title}`.slice(0, 75) },
          value: String(i.number),
        })),
      }, {
        type: "button", action_id: "issue_select_confirm",
        text: { type: "plain_text", text: "검토 시작" }, style: "primary",
      }],
    },
  ];
}

export function approvalBlocks(diffSummary: string) {
  return [
    { type: "section", text: { type: "mrkdwn", text: `*변경 요약*\n\`\`\`${diffSummary.slice(0, 2800)}\`\`\`` } },
    {
      type: "actions",
      elements: [
        { type: "button", action_id: "pr_approve", text: { type: "plain_text", text: "승인하고 PR 생성" }, style: "primary" },
        { type: "button", action_id: "pr_reject", text: { type: "plain_text", text: "취소" }, style: "danger" },
      ],
    },
  ];
}

export function issueDraftBlocks() {
  return [
    { type: "section", text: { type: "mrkdwn", text: "위 내용을 *이슈로 등록*할까요?" } },
    { type: "actions", elements: [
      { type: "button", action_id: "issue_register", text: { type: "plain_text", text: "이슈로 등록" }, style: "primary" },
      { type: "button", action_id: "issue_cancel", text: { type: "plain_text", text: "취소" }, style: "danger" },
    ]},
  ];
}

export function questionBlocks(question: string, options: QuestionOption[]) {
  return [
    { type: "section", text: { type: "mrkdwn", text: `*${question}*` } },
    {
      type: "actions",
      elements: options.map((o) => ({
        type: "button", action_id: "answer_option", value: o.value,
        text: { type: "plain_text", text: o.label.slice(0, 75) },
      })),
    },
  ];
}
