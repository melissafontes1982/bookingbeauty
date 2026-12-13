import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatPriceEUR, getDepositConfig } from "@/lib/schedule";

export type FaltaTarget = {
  id: string;
  client_name: string;
  service_name: string;
  appointment_date: string;
  start_time: string;
};

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function FaltaDialog({ target, onClose }: { target: FaltaTarget | null; onClose: () => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        {target ? <Inner key={target.id} target={target} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Inner({ target, onClose }: { target: FaltaTarget; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [paid, setPaid] = useState<boolean | null>(null);
  const [amount, setAmount] = useState(getDepositConfig()?.amount ?? "10");
  const [error, setError] = useState<string | null>(null);

  const value = paid ? Number(amount.replace(",", ".")) : 0;
  const valid = paid === false || (paid === true && Number.isFinite(value) && value > 0);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("appointments")
        .update({ status: "faltou", deposit_amount: value })
        .eq("id", target.id)
        .in("status", ["confirmado", "pendente"]);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appointments"] });
      onClose();
    },
    onError: (e) => setError((e as Error).message),
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display text-xl">Registar falta</DialogTitle>
        <DialogDescription>
          {target.client_name} · {target.service_name} · {ddmm(target.appointment_date)} às {target.start_time.slice(0, 5)}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        <p className="text-sm text-foreground/70">
          Numa falta, o valor do serviço <strong>não entra no caixa</strong>. Só entra o sinal, se o cliente o tinha pago.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={paid === true}
            onClick={() => setPaid(true)}
            className={`min-h-14 rounded-xl px-3 text-sm font-semibold ${
              paid === true ? "bg-primary text-primary-foreground" : "glass-soft text-foreground/80"
            }`}
          >
            Tinha pago sinal
          </button>
          <button
            type="button"
            aria-pressed={paid === false}
            onClick={() => setPaid(false)}
            className={`min-h-14 rounded-xl px-3 text-sm font-semibold ${
              paid === false ? "bg-primary text-primary-foreground" : "glass-soft text-foreground/80"
            }`}
          >
            Sem sinal
          </button>
        </div>

        {paid === true ? (
          <label className="block">
            <span className="eyebrow">Valor do sinal recebido (€)</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-border bg-input px-4 py-3 text-base outline-none focus:ring-2 focus:ring-ring sm:text-sm"
            />
            {valid ? (
              <span className="mt-1 block text-xs text-foreground/60">
                Entra no caixa: {formatPriceEUR(value)}
              </span>
            ) : (
              <span className="mt-1 block text-xs text-destructive">Indique um valor maior que zero.</span>
            )}
          </label>
        ) : null}
        {paid === false ? <p className="text-xs text-foreground/60">Nada entra no caixa por esta marcação.</p> : null}

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="min-h-12 rounded-xl border border-border px-4 text-sm font-semibold">
            Voltar
          </button>
          <button
            type="button"
            disabled={!valid || save.isPending}
            onClick={() => {
              setError(null);
              save.mutate();
            }}
            className="min-h-12 flex-1 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {save.isPending ? "A guardar…" : "Confirmar falta"}
          </button>
        </div>
      </div>
    </>
  );
}
