import { Sandbox, type SandboxOpts } from "@e2b/desktop"

export { Sandbox, SandboxNotFoundError, CommandExitError } from "@e2b/desktop"

// @e2b/desktop starts the display with `-ac`, which turns X access control off
// for the server's whole life: any local user could drive the screen, and
// `xhost -` can't undo it. Account computers start it the same way without
// `-ac`, and computerShell then admits only the desktop's user.
export class AccountDesktop extends Sandbox {
  protected override async _start(
    display: string,
    opts?: SandboxOpts & { resolution?: [number, number]; dpi?: number }
  ) {
    this.display = display
    const [width, height] = opts?.resolution ?? [1024, 768]
    const xvfb = await this.commands.run(
      `Xvfb ${display} -screen 0 ${width}x${height}x24 -retro -dpi ${opts?.dpi ?? 96} -nolisten tcp -nolisten unix`,
      { background: true, timeoutMs: 0 }
    )
    await xvfb.disconnect()
    if (
      !(await this.waitAndVerify(
        `xdpyinfo -display ${display}`,
        (result) => result.exitCode === 0
      ))
    )
      throw new Error("Could not start Xvfb")
    const xfce = await this.commands.run("startxfce4", {
      background: true,
      timeoutMs: 0,
    })
    await xfce.disconnect()
    if (
      !(await this.waitAndVerify(
        "pgrep -x xfce4-session >/dev/null && pgrep -x xfwm4 >/dev/null && pgrep -x xfdesktop >/dev/null",
        (result) => result.exitCode === 0,
        60
      ))
    )
      throw new Error("Could not start XFCE")
  }
}
