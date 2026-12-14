# NInfer's prefix cache turns off when Windows refuses the pinned RAM

At start the server pins the host prefix cache (`--host-context-mib`, now 6144). If `cudaHostAlloc` fails, the log says `could not pin its Host tier ... prefix reuse is off` and `context store: off for this run`. The server keeps running, so nothing looks broken, but every turn re-reads the whole conversation: a 72K prompt then takes about 35 s instead of about 3 s.

- Check the latest start in `logs\ninfer-qwen4-task.log` for `pinned Host tier` before measuring anything.
- In past logs the pin failed at 14 to 19 GB free RAM and succeeded at 15 to 21 GB; it depends on other programs, not on a fixed number. Closing heavy programs before starting the server fixed it on 2026-12-14.
- The launcher comment warns against raising the cache further or adding `--context-nvme-mib` on this 32 GB machine.
