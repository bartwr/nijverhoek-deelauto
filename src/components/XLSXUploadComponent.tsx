'use client'

import { useState, useRef } from 'react'
import * as XLSX from 'xlsx'
import { processReservationSheet } from '@/lib/parse-reservation-xlsx'
import { ProcessedReservationData } from '@/types/models'

interface XLSXUploadComponentProps {
	onFileUpload: (data: ProcessedReservationData[]) => void
}

export default function XLSXUploadComponent({ onFileUpload }: XLSXUploadComponentProps) {
	const [isDragOver, setIsDragOver] = useState(false)
	const [isProcessing, setIsProcessing] = useState(false)
	const [error, setError] = useState('')
	const fileInputRef = useRef<HTMLInputElement>(null)

	const handleFile = async (file: File) => {
		if (!file.name.toLowerCase().endsWith('.xlsx') && !file.name.toLowerCase().endsWith('.xls')) {
			setError('Alleen Excel bestanden (.xlsx, .xls) zijn toegestaan')
			return
		}

		setIsProcessing(true)
		setError('')

		try {
			const data = await file.arrayBuffer()
			const workbook = XLSX.read(data, { type: 'array' })
			
			// Get the first worksheet
			const firstSheetName = workbook.SheetNames[0]
			const worksheet = workbook.Sheets[firstSheetName]
			
			// Convert to array of arrays
			const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 })
			
			const processedData = processReservationSheet(
				jsonData as unknown[][]
			)
			
			if (processedData.length === 0) {
				setError('Geen geldige data gevonden in het Excel bestand. Controleer of de kolommen correct zijn en of er data in de rijen staat.')
				return
			}

			onFileUpload(processedData)
		} catch (error) {
			setError(error instanceof Error ? error.message : 'Fout bij verwerken van Excel bestand')
		} finally {
			setIsProcessing(false)
		}
	}

	const handleDrop = (e: React.DragEvent) => {
		e.preventDefault()
		setIsDragOver(false)

		const files = Array.from(e.dataTransfer.files)
		if (files.length > 0) {
			handleFile(files[0])
		}
	}

	const handleDragOver = (e: React.DragEvent) => {
		e.preventDefault()
		setIsDragOver(true)
	}

	const handleDragLeave = (e: React.DragEvent) => {
		e.preventDefault()
		setIsDragOver(false)
	}

	const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const files = e.target.files
		if (files && files.length > 0) {
			handleFile(files[0])
		}
	}

	const handleClick = () => {
		fileInputRef.current?.click()
	}

	return (
		<div className="bg-white dark:bg-gray-800 rounded-lg shadow-md p-6">
			<h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
				Stap 1: Selecteer het XLSX bestand
			</h3>
			
			<div
				className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
					isDragOver
						? 'border-blue-500 bg-blue-50 dark:bg-blue-900'
						: 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
				}`}
				onDrop={handleDrop}
				onDragOver={handleDragOver}
				onDragLeave={handleDragLeave}
			>
				<div className="space-y-4">
					<div className="mx-auto w-12 h-12 text-gray-400 dark:text-gray-500">
						<svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								strokeWidth={2}
								d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
							/>
						</svg>
					</div>
					
					<div>
						<p className="text-lg font-medium text-gray-900 dark:text-gray-100">
							Sleep je Excel bestand hierheen
						</p>
						<p className="text-sm text-gray-500 dark:text-gray-400">
							of klik om een bestand te selecteren
						</p>
					</div>
					
					<button
						type="button"
						onClick={handleClick}
						disabled={isProcessing}
						className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
					>
						{isProcessing ? 'Verwerken...' : 'Bestand selecteren'}
					</button>
					
					<input
						ref={fileInputRef}
						type="file"
						accept=".xlsx,.xls"
						onChange={handleFileInputChange}
						className="hidden"
					/>
				</div>
			</div>

			{error && (
				<div className="mt-4 p-4 bg-red-50 dark:bg-red-900 text-red-800 dark:text-red-200 rounded-md">
					{error}
				</div>
			)}

			<div className="mt-6 text-sm text-gray-500 dark:text-gray-400">
				<p className="font-medium mb-2">Verwachte kolommen in het Excel bestand:</p>
				<ul className="list-disc list-inside space-y-1">
					<li>Naam gebruiker</li>
					<li>Gereserveerde starttijd</li>
					<li>Gereserveerde eindtijd</li>
					<li>Effectieve starttijd</li>
					<li>Effectieve eindtijd</li>
					<li>Nummerplaat</li>
					<li>Opmerkingen bij de reservering</li>
					<li>Kilometerteller start</li>
					<li>Kilometerteller einde</li>
					<li>Gereden kilometers</li>
				</ul>
				<p className="mt-2">
					Ritten met een annuleringsdatum of status geannuleerd
					worden overgeslagen.
				</p>
			</div>
		</div>
	)
}
