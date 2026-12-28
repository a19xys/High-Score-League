"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatScore } from "@/lib/format";
import type { WeekStatus } from "@/types";

type PreviewResult = {
  weekId: string;
  playerId: string;
  username: string;
  finalScore: number;
  rank: number;
  leaguePoints: number;
  isFirstPlace: boolean;
  isSecondPlace: boolean;
  isThirdPlace: boolean;
  submittedAt: string;
};

type WeeklyResultsResponse = {
  ok: boolean;
  error?: string;
  dryRun?: boolean;
  cutoffAt?: string;
  memberCount?: number;
  results?: PreviewResult[];
};

export function WeeklyResultsActions({
  weekId,
  weekStatus,
}: {
  weekId: string;
  weekStatus: WeekStatus;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<WeeklyResultsResponse | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const canGenerate = weekStatus === "closed" || weekStatus === "published";

  function callResults(dryRun: boolean) {
    setMessage(null);
    startTransition(async () => {
      const response = await fetch(`/api/admin/weeks/${weekId}/weekly-results`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun }),
      });
      const payload = (await response.json()) as WeeklyResultsResponse;

      if (!response.ok || !payload.ok) {
        setMessage(payload.error ?? "No se pudo calcular resultados.");
        return;
      }

      if (dryRun) {
        setPreview(payload);
        return;
      }

      setMessage("Resultados oficiales generados.");
      setPreview(payload);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button
          className="rounded-md border px-3 py-2 text-sm font-semibold theme-border theme-hover disabled:cursor-not-allowed disabled:opacity-50"
          disabled={isPending || !canGenerate}
          onClick={() => callResults(true)}
          title={canGenerate ? undefined : "La semana debe estar cerrada."}
          type="button"
        >
          Preview resultados
        </button>
        <button
          className="rounded-md border px-3 py-2 text-sm font-semibold theme-border theme-hover disabled:cursor-not-allowed disabled:opacity-50"
          disabled={isPending || !canGenerate}
          onClick={() => callResults(false)}
          title={canGenerate ? undefined : "Primero cierra la semana."}
          type="button"
        >
          {weekStatus === "published"
            ? "Regenerar resultados oficiales"
            : "Publicar resultados oficiales"}
        </button>
      </div>
      {!canGenerate ? (
        <p className="text-sm text-[var(--warning-text)]">
          El cron solo cierra la semana y revela puntuaciones. La publicación
          oficial queda disponible cuando la semana esté cerrada.
        </p>
      ) : null}
      {message ? <p className="text-sm theme-text-muted">{message}</p> : null}
      {preview?.results ? (
        <div className="overflow-x-auto rounded-lg border theme-border">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs font-semibold uppercase theme-table-head">
              <tr>
                <th className="px-4 py-3">Rank</th>
                <th className="px-4 py-3">Jugador</th>
                <th className="px-4 py-3">Puntuación</th>
                <th className="px-4 py-3">Puntos</th>
                <th className="px-4 py-3">Podio</th>
              </tr>
            </thead>
            <tbody className="divide-y theme-border theme-surface">
              {preview.results.map((result) => (
                <tr
                  className="theme-hover"
                  key={`${result.weekId}-${result.playerId}-${result.rank}`}
                >
                  <td className="px-4 py-3 font-semibold theme-text">
                    #{result.rank}
                  </td>
                  <td className="px-4 py-3 theme-text">@{result.username}</td>
                  <td className="px-4 py-3 font-semibold theme-text">
                    {formatScore(result.finalScore)}
                  </td>
                  <td className="px-4 py-3 theme-text-muted">
                    {result.leaguePoints}
                  </td>
                  <td className="px-4 py-3 theme-text-muted">
                    {result.isFirstPlace
                      ? "1º"
                      : result.isSecondPlace
                        ? "2º"
                        : result.isThirdPlace
                          ? "3º"
                          : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t px-4 py-3 text-xs theme-border theme-text-muted">
            Corte: {preview.cutoffAt ?? "-"} · Miembros elegibles:{" "}
            {preview.memberCount ?? "-"}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function SubmissionValidityButton({
  submissionId,
  attempt,
  isValid,
}: {
  submissionId: string;
  attempt?: {run:string;n:number;revoked:boolean;review:boolean};
  isValid: boolean;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const [reason,setReason]=useState("");
  function updateValidity(nextValue: boolean, operation="validity") {
    setMessage(null);
    if(attempt && !reason.trim()) return setMessage("Escribe el motivo de la decisión.");
    const revoke=operation==="revoke" && attempt;
    startTransition(async () => {
      const endpoint = revoke ? `/api/admin/competition-sessions/${attempt.run}` : `/api/admin/submissions/${submissionId}`;
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(revoke ? {reason} : attempt ? {reason,operation,isValid:nextValue} : {isValid:nextValue}),
      });
      const payload = (await response.json()) as { ok: boolean; error?: string;code?: string };

      if (!response.ok || !payload.ok) {
        setMessage(payload.error ?? payload.code ?? "No se pudo actualizar la submission.");
        return;
      }

      setReason("");
      router.refresh();
    });
  }

  return (
    <div className="space-y-1">
      {attempt ? <div className="grid gap-1">
        <small>Intento {attempt.n} · {attempt.run.slice(0,8)}{attempt.revoked ? " · Sesión revocada" : ""}</small>
        <input aria-label="Motivo de la decisión" className="rounded border bg-transparent p-2 theme-border" maxLength={500}
          value={reason} onChange={event=>setReason(event.target.value)} placeholder="Motivo de la decisión" />
        <button type="button" disabled={isPending} onClick={()=>updateValidity(isValid,attempt.review?"resolve":"review")}>
          {attempt.review?"Cerrar revisión":"Abrir revisión"}
        </button>
        {!attempt.revoked && <button type="button" disabled={isPending} onClick={()=>updateValidity(isValid,"revoke")}>Revocar sesión</button>}
      </div> : null}
      <button
        className="rounded-md border px-3 py-2 text-xs font-semibold theme-border theme-hover disabled:cursor-not-allowed disabled:opacity-50"
        disabled={isPending}
        onClick={() => updateValidity(!isValid)}
        type="button"
      >
        {isValid ? "Marcar inválida" : "Marcar válida"}
      </button>
      {message ? <p className="text-xs text-[var(--warning-text)]">{message}</p> : null}
    </div>
  );
}
