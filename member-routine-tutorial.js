/* 대표 루틴은 첫 맞춤 배정 전까지 보여 주며, 신청·배정 데이터로 저장하지 않습니다. */
(() => {
  "use strict";
  const title = "대표적 루틴 샘플";
  const plans = [
    { label: "하체위주 루틴", ids: ["EX016", "EX005", "EX004", "EX010", "EX002"] },
    { label: "상체위주 루틴", ids: ["EX002", "EX006", "EX003", "EX017", "EX016"] },
    { label: "전신 루틴", ids: ["EX016", "EX004", "EX002", "EX006", "EX003", "EX017"] }
  ];

  async function hasAssignmentHistory(client, userId) {
    // 비활성화된 과거 배정도 포함합니다. 신청만 하고 기다리는 회원은 계속 운동할 수 있습니다.
    const { data, error } = await client.from("member_routines").select("id")
      .eq("user_id", userId).limit(1).maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  function render({ userId, captureWeightRecord }) {
    const routine = window.RoutineComponents.parseRoutineJson(JSON.stringify({
      routineSummary: title,
      days: plans.map((plan, index) => ({
        day: index + 1,
        exercises: plan.ids.map((exerciseId, i) => ({
          exerciseId, order: i + 1, reps: 15, sets: 3, restSec: 60
        }))
      }))
    }));
    // 예시 카드의 교체·추가·횟수 변경은 적용하지 않고, 세트 완료 체크만 별도로 구분합니다.
    const root = window.RoutineComponents.renderRoutine(routine, {
      layout: "tabs", userId, captureWeightRecord,
      patternGroupLabel: title + " 선택",
      patternLabels: plans.map(plan => plan.label),
      completionContext: { userId: String(userId), sourceKind: "starter", routineId: "starter", revision: "1" }
    });
    root.classList.add("member-routine-tutorial");
    root.querySelector(".routine-component-summary").remove();
    return root;
  }

  window.MemberRoutineTutorial = Object.freeze({ title, hasAssignmentHistory, render });
})();
