param([string]$LinesFile, [string]$OutDir, [string]$Voice = 'Zira', [int]$Rate = 0)
# Voice step: turns each script line into its own wav file with a Windows built-in voice.
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $s.SelectVoice("Microsoft $Voice Desktop") } catch { }
$s.Rate = $Rate
$lines = Get-Content -Raw -Encoding UTF8 $LinesFile | ConvertFrom-Json
$i = 0
foreach ($l in @($lines)) {
  $s.SetOutputToWaveFile((Join-Path $OutDir ("line" + $i + ".wav")))
  $s.Speak($l)
  $s.SetOutputToNull()
  $i++
}
$s.Dispose()
