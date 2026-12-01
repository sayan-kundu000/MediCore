import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.processor import process_synthetic_lab_csv


def run_benchmark(rows: int = 5000) -> dict[str, float | int]:
    header = "sample_id,test_code,value,unit,ref_low,ref_high\n"
    sample_lines = [
        f"SYN-BENCH-{i},2093-3,{140 + (i % 80)},mg/dL,125,200"
        if i % 10 != 0
        else f"SYN-BENCH-{i},718-7,13.5,mg/dL,12.0,17.5"
        for i in range(rows)
    ]
    csv_text = header + "\n".join(sample_lines)

    t0 = time.perf_counter()
    report = process_synthetic_lab_csv(csv_text)
    elapsed = time.perf_counter() - t0
    throughput = round(rows / elapsed, 1) if elapsed > 0 else float(rows)

    return {
        "rowsProcessed": report["totalRows"],
        "validCount": report["validCount"],
        "rejectedCount": report["rejectedCount"],
        "elapsedMs": round(elapsed * 1000, 2),
        "rowsPerSecond": throughput,
    }


if __name__ == "__main__":
    print(run_benchmark())
