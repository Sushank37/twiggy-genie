import { Check, X } from "lucide-react";
import { orderStatus, stages } from "./format";
export function Timeline({
  status,
  events,
}: {
  status: string;
  events: { status: string; createdAt: string | Date }[];
}) {
  const cancelled = status === "CANCELLED";
  const steps = cancelled ? events.map((e) => e.status) : stages;
  return (
    <ol className="timeline journey" aria-label="Simulated delivery progress">
      {steps.map((stage) => {
        const record = events.find((e) => e.status === stage);
        const current = status === stage;
        return (
          <li
            key={stage}
            className={
              current
                ? cancelled
                  ? "cancelled"
                  : "current"
                : record
                  ? "complete"
                  : "upcoming"
            }
            aria-current={current ? "step" : undefined}
          >
            <span className="marker">
              {stage === "CANCELLED" ? (
                <X />
              ) : record && (!current || stage === "DELIVERED") ? (
                <Check />
              ) : null}
            </span>
            <span>{orderStatus(stage)}</span>
            {record ? (
              <time dateTime={new Date(record.createdAt).toISOString()}>
                {new Date(record.createdAt).toLocaleTimeString("en-IN", {
                  hour: "numeric",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </time>
            ) : (
              <span className="sr-only">Upcoming</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
export function ReviewTitle({
  stage,
  double,
}: {
  stage: number;
  double: boolean;
}) {
  return (
    <div className={"reviewTitle" + (stage === 2 ? " second" : "")}>
      {(double || stage === 2) && <small>Step {stage} of 2</small>}
      <h2>{stage === 2 ? "Confirm high-value order" : "Review your order"}</h2>
      {(double || stage === 2) && <p>No order has been placed yet.</p>}
    </div>
  );
}
