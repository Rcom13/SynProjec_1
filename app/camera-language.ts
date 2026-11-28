/**
 * How FRAME asks the language model to think about the camera.
 *
 * Generated video looks artificial when every shot drifts for no reason, light comes from
 * nowhere and nothing reacts to the action. These rules make a locked-off camera the default,
 * require a reason and an end frame for every move, and ask for a film-wide visual plan
 * (story.direction) before any shot is written.
 */

export const CAMERA_STYLES = [
  {
    id: "auto",
    name: "跟随创意",
    detail: "由内容决定拍法，默认少动。",
    rule: "由内容决定拍法；仍以固定机位为默认，只在有理由时运动。",
  },
  {
    id: "still",
    name: "静观固定",
    detail: "三脚架固定机位，靠构图和画面内的动作推进。",
    rule: "全片使用三脚架固定机位，至多一个镜头做一次缓慢的运动。靠构图、景别变化和画面内的动作推进，不用运镜制造变化。",
  },
  {
    id: "handheld",
    name: "纪实手持",
    detail: "手持跟随，带轻微晃动，像有人在现场拍。",
    rule: "全片手持或肩扛，平视为主，带呼吸般的轻微晃动；跟随人物时略有滞后，允许小幅重新构图和对焦。不做平滑的推拉、环绕和升降。",
  },
  {
    id: "tracking",
    name: "流畅跟拍",
    detail: "稳定器或轨道，镜头只随人物移动。",
    rule: "使用稳定器或轨道，摄影机只随人物或主体的位移而移动，速度与其一致，主体停下时镜头也停下。主体静止的时刻保持固定，不做与主体无关的运动。",
  },
] as const;

export type CameraStyle = (typeof CAMERA_STYLES)[number];
export type CameraStyleId = CameraStyle["id"];

export function cameraStyleById(id: string): CameraStyle | undefined {
  return CAMERA_STYLES.find(style => style.id === id);
}

export const CAMERA_LANGUAGE_SYSTEM = `启用 FRAME 镜头语言规则：
1. 固定机位是默认。只有三种理由可以让摄影机运动：跟随主体的位移；揭示此前在画面外的信息；在情绪转折的一拍靠近或远离人物。找不到理由的镜头保持固定，由画面内的动作、光线变化和景深承担变化。
2. 每个镜头最多一次运动，并写清四件事：由画面里的哪个动作触发、沿什么路径、多快、停在什么画面。运动与动作同步，例如“她抬头的同时开始缓推，停在她的眼睛”。不得使用没有对象的环绕、没有理由的缓慢推近、连续变向或炫技式的穿越。除非镜头风格另有要求，运动镜头不超过镜头总数的一半。
3. 每个镜头写明景别、机位高度与角度（平视、低机位、俯拍、过肩或主观）和焦段感受（广角、标准或长焦，景深深或浅）。机位要回答“谁在看、离多近”。相邻镜头的景别或角度要有明显差异，并保持轴线、视线方向和运动方向一致；用动作、视线或声音把前一镜交给下一镜。
4. 支撑方式决定运动的质感：三脚架是稳的；手持带呼吸般的轻微晃动和略微滞后的跟随；稳定器与轨道平滑，但速度跟随主体。全片保持同一种支撑方式，除非转折需要改变。
5. 光必须有来源：窗、灯、屏幕、火或天光，写清方向和软硬，并在全片保持一致。允许阴影、逆光和不均匀的曝光，不要把画面写成处处明亮均匀。
6. 留下真实拍摄的痕迹：人物的停顿、重心转移和视线变化，衣物、头发、雾气、灰尘或水面对动作的物理反应，前景遮挡和焦外的环境。每个镜头只写与本镜动作有关的一两处。
7. 按创作合同的时间线逐镜拍摄。长段用构图、观察角度或动作节拍的变化细分。同一个动作可以先交代空间，再切到动作细节与可见反应，不重复拍同一进度。
8. camera 字段按“景别 · 机位与角度 · 焦段与景深 · 支撑方式 · 固定或运动（触发、路径、速度、落点）”写成一到两句。prompt 字段把同样的拍法用自然语言织进动作描述，放在它对应的动作之后，不要另起一段罗列术语。
9. 每条 prompt 都要能单独提交给视频模型：写出人物的外观锚点和所在场景，不用“同上”“继续”或只有代词的指代。`;

const GENERIC_GUIDE = "使用可迁移的结构：人物或主体与外观、动作、对象或阻碍、可见结果、拍法（固定机位或一次有理由的运动）、有来源的光线、必要声音。";

/** Guides are matched on the model family, so "Seedance", "seedance 2.0 pro" and "Seedance 2.0" agree. */
const VIDEO_MODEL_GUIDES = [
  { name: "Seedance 2.0", match: /seedance/i, guide: "使用自然、明确的中文连续描述：人物身份锚点、动作起点、动作变化、可见结果、拍法（固定机位或一次有理由的运动）、有来源的光线和声音。动作必须可执行，不堆砌关键词。" },
  { name: "Veo 3.1", match: /veo/i, guide: "按 subject + action + context + camera + lighting + native audio 组织。先写人物和事件，再写帮助理解事件的拍法、光线与声音。" },
  { name: "Kling 3.0", match: /kling|可灵/i, guide: "写清时间段、主体动作、对象反应、场景连续性、拍法（固定机位或一次有理由的运动）、光线与必要声音。多镜头之间用结果触发下一动作。" },
  { name: "Runway Gen-4.5", match: /runway|gen-?\d/i, guide: "使用简洁、正向的动态描述，聚焦主体动作、环境响应、拍法（固定机位或一次镜头运动）与光线；不要写负面提示、命令句或画质词。" },
  { name: "Sora 2", match: /sora/i, guide: "使用连贯自然语言写清时间推进、人物选择、物理运动、空间关系、拍法（固定机位或一次镜头变化）、光线与同步声音。" },
  { name: "Wan 2.2", match: /\bwan|万相/i, guide: "用连贯的自然语言写成一段，顺序为主体与外观、场景、动作过程、拍法（景别、机位、固定或一次运动）、光线；镜头术语用通用说法，不写负面提示和画质词。" },
] as const;

export const VIDEO_MODEL_NAMES: readonly string[] = VIDEO_MODEL_GUIDES.map(item => item.name);

export function videoModelGuide(model: string): string {
  return VIDEO_MODEL_GUIDES.find(item => item.match.test(model))?.guide ?? GENERIC_GUIDE;
}

export function shotCount(duration: number): number {
  if (duration <= 4) return 1;
  if (duration <= 8) return 2;
  if (duration <= 15) return 3;
  if (duration <= 22) return 4;
  return duration <= 26 ? 5 : 6;
}

export function shotTimeline(duration: number) {
  const count = shotCount(duration);
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor(index * duration / count);
    const end = Math.floor((index + 1) * duration / count);
    return { id: index + 1, time: `${start}–${end}s` };
  });
}
