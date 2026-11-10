param([string]$SourcePath, [string]$OutputPath)
$ErrorActionPreference = 'Stop'
$office = $null
$deck = $null
try {
    $office = New-Object -ComObject PowerPoint.Application
    # Work only on Hikari's temporary copy, read-only and without a window.
    $deck = $office.Presentations.Open($SourcePath, -1, 0, 0)
    $deck.PrintOptions.OutputType = 1
    $deck.PrintOptions.RangeType = 1
    # Include hidden slides so PDF page numbers match source slide numbers.
    foreach ($slide in $deck.Slides) {
        $slide.SlideShowTransition.Hidden = 0
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($slide)
    }
    $deck.SaveAs($OutputPath, 32)
    $deck.Saved = -1
} catch {
    # Never emit Office exception values: these may contain private file paths.
    exit 1
} finally {
    if ($null -ne $deck) {
        $deck.Close()
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($deck)
    }
    if ($null -ne $office) {
        # PowerPoint can share an existing application. Never Quit a user's app.
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($office)
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
