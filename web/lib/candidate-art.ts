import type { Candidate } from "@/lib/quest";

export function candidateArt(candidate: Candidate) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 416;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.fillStyle = candidate.colour;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#20251c";
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.26;
  const centerX = candidate.rank === 1 ? 208 : 112;
  for (const radius of [52, 85, 118, 151]) {
    ctx.beginPath();
    ctx.arc(centerX, 192, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#20251c";
  ctx.font = "700 160px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(candidate.name.slice(0, 1).toUpperCase(), 160, 248);
  ctx.textAlign = "left";
  ctx.font = "bold 16px monospace";
  ctx.fillText("ONEAWAY   /   SAMPLE", 20, 36);
  ctx.fillRect(20, 321, 280, 1);
  ctx.font = "600 35px Arial, sans-serif";
  ctx.fillText(candidate.name, 20, 367);
  ctx.font = "bold 15px monospace";
  ctx.fillText(`${candidate.role.toUpperCase()}   /   RANK 0${candidate.rank}`, 20, 396);
  return canvas.toDataURL();
}
