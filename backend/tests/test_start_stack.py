import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

POWERSHELL = shutil.which("pwsh")
START_STACK = Path(__file__).resolve().parents[2] / "Start-Stack.ps1"


@unittest.skipUnless(POWERSHELL, "PowerShell 7 is needed to exercise Start-Stack.ps1")
class StartStackTests(unittest.TestCase):
    def run_start(self, switch="", login_exit=0):
        with tempfile.TemporaryDirectory() as directory:
            script = Path(directory) / "Start-Stack.ps1"
            shutil.copyfile(START_STACK, script)
            (Path(directory) / ".env").write_text(
                "ENTRA_TENANT_ID=00000000-0000-0000-0000-000000000001\n"
                "ENTRA_CLIENT_ID=00000000-0000-0000-0000-000000000002\n"
                "LLM_BASE_URL=https://example.services.ai.azure.com/openai/v1\n"
                "LLM_MODEL=gpt-4.1\n"
                "LLM_API_KEY=\n"
            )
            result = subprocess.run(
                [
                    POWERSHELL,
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    """
                    $global:calls = [System.Collections.Generic.List[object]]::new()
                    function Get-Command { [pscustomobject]@{Source='Test-Engine'} }
                    function Test-Engine {
                        $global:calls.Add(@($args))
                        $global:LASTEXITCODE = if ($args -contains 'login') {
                            [int]$env:TEST_LOGIN_EXIT
                        } else { 0 }
                    }
                    $switches = @{}
                    if ($env:TEST_START_SWITCH) {
                        $switches[$env:TEST_START_SWITCH.TrimStart('-')] = $true
                    }
                    & $env:TEST_START_SCRIPT @switches
                    Write-Output ('CALLS=' + (ConvertTo-Json -InputObject $global:calls.ToArray() -Depth 5 -Compress))
                    exit 0
                    """,
                ],
                env={
                    **os.environ,
                    "TEST_START_SCRIPT": str(script),
                    "TEST_START_SWITCH": switch,
                    "TEST_LOGIN_EXIT": str(login_exit),
                },
                capture_output=True,
                text=True,
                timeout=30,
            )
        self.assertEqual(result.returncode, 0, result.stderr)
        line = next(line for line in result.stdout.splitlines() if line.startswith("CALLS="))
        return json.loads(line.removeprefix("CALLS="))

    def test_keyless_azure_can_start_without_cli_override(self):
        calls = self.run_start()
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][-3:], ["up", "--build", "--detach"])
        self.assertEqual(calls[0].count("-f"), 1)

    def test_azure_login_builds_and_signs_in_before_starting(self):
        calls = self.run_start("-AzureLogin")
        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[0][-2:], ["build", "backend"])
        self.assertIn("login", calls[1])
        self.assertIn("--use-device-code", calls[1])
        self.assertIn("00000000-0000-0000-0000-000000000001", calls[1])
        self.assertEqual(calls[2][-3:], ["up", "--build", "--detach"])
        self.assertTrue(all(call.count("-f") == 2 for call in calls))

    def test_azure_cli_reuses_sign_in_without_logging_in_again(self):
        calls = self.run_start("-AzureCli")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].count("-f"), 2)
        self.assertNotIn("login", calls[0])

    def test_login_failure_does_not_start_the_stack(self):
        calls = self.run_start("-AzureLogin", login_exit=1)
        self.assertEqual(len(calls), 2)
        self.assertFalse(any("up" in call for call in calls))


if __name__ == "__main__":
    unittest.main()
