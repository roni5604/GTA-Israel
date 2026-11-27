# Run in PowerShell on the gaming PC:  powershell -ExecutionPolicy Bypass -File tools\check_hardware.ps1
# Prints what Unreal Engine 5 cares about. Paste the output to the agent.
Get-CimInstance Win32_VideoController | Select-Object Name, @{n='VRAM_GB';e={[math]::Round($_.AdapterRAM/1GB,1)}}, DriverVersion | Format-List
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors | Format-List
"RAM_GB: " + [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1)
Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n='Free_GB';e={[math]::Round($_.Free/1GB,0)}} | Format-Table
"Note: AdapterRAM is capped at 4 GB by Windows for some cards; check the GPU model name for real VRAM."
"UE5 guide: RTX 2060 / 8 GB VRAM minimum for Lumen+Nanite, 32 GB RAM and ~120 GB free SSD recommended."
