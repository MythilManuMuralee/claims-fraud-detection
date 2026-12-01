Source: GenAI Usecase Hackathon.docx (official brief)

# Use Case: Claims Fraud Detection - Application Build & Deployment

**Description:**
Fraudulent claims pose financial risks across industries. A rule-based fraud detection system, leveraging structured rules and analysis, helps flag suspicious claims for investigation.

## Prerequisites

- Policies dummy data
- Investigators data (Admin users’ data)
- Fraud detection rules data

## User Stories –

### User Story: Submit a Claim as a Policyholder

**Title:**
As a policyholder, I want to submit a claim with all required details so that the insurer can process my request quickly and accurately.

**Description:**
A policyholder who has experienced a loss or event covered under their insurance policy (e.g., accident, theft, hospitalization) needs to initiate a claim. The system should guide the user through a step-by-step submission process, capturing all necessary claim-related data and uploading supporting documents to ensure the claim is processed without delays.

**Main Flow / UI Fields to Capture:**

- Policy Selection
  - Policy Number
  - Type of Policy (Health, Auto, Home, etc.)
- Claim Type
  - Nature of Claim (Accident, Theft, Medical, Natural Disaster, etc.)
  - Date and Time of Incident
  - Location of Incident
- Incident Details
  - Description of the Incident
  - Was any third party involved? (Yes/No)
  - Police Report Filed? (Yes/No)
    - If yes: Report Number, Police Station Name
  - Any injuries/deaths involved? (Yes/No)
    - If yes: Person Details
- Claimant Information
  - Is the claimant the policyholder? (Yes/No)
    - If no: Claimant Name, Relationship to Policyholder
  - Contact Details (Phone, Email)
- Declaration and Consent
  - Checkbox to confirm accuracy of information.
  - Checkbox to consent for data sharing and fraud checks.
  - Digital signature or OTP verification
- Submit Claim
  - Generate Claim Reference Number

**Validation rules:**

| Field Name | Validation Rules | Validation Type | Error Message (Sample) |
|---|---|---|---|
| Policy Number | Must match format (e.g., 10–15 alphanumeric chars); must exist and be active | Regex + Lookup | "Invalid or inactive policy number." |
| Policy Type | Should match the selected policy number (auto-check) | Cross-field | "Policy type mismatch with selected policy." |
| Claim Type | Should be one of the allowed types for this policy (e.g., Health claims not allowed on Auto policy) | Cross-field Lookup | "Selected claim type is not applicable for this policy." |
| Date of Incident | Must be a past date; must be within policy’s coverage period | Date + Business Rule | "Incident date must be within the policy period and not in the future." |
| Time of Incident | Optional; if entered, should be in HH:mm format | Format | "Invalid time format. Use HH:mm." |
| Location of Incident | Must be a valid city/town name (no numeric/symbols); optional GPS input allowed | Format + Lookup (optional) | "Enter a valid location." |
| Description of Incident | Minimum 15 characters, max 500; no only-uppercase text; check for meaningful description | Length + NLP (optional) | "Please provide a valid, detailed description of the incident." |
| Third Party Involvement | If Yes, must capture third party name/contact | Conditional + Required | "Please enter third party details." |
| Police Report Filed | If Yes, must capture Report Number and Station Name | Conditional + Required | "Police report details are mandatory if you selected 'Yes'." |
| Police Report Number | Must be alphanumeric, 5-20 characters | Regex | "Invalid police report number." |
| Police Station Name | Only alphabets, minimum 3 characters | Regex | "Invalid police station name." |
| Injuries/Deaths | If Yes, require person name, type of injury/death, age (if applicable) | Conditional | "Injury details are required." |
| Claimant Name | Only alphabets and spaces, 2–100 characters | Regex | "Enter a valid name without numbers or symbols." |
| Relationship to Policyholder | Must be one of: Self, Spouse, Child, Parent, Other | Enum | "Select a valid relationship." |
| Email Address | Must be in valid email format; check domain | Regex + Domain Check | "Enter a valid email address." |
| Phone Number | Must be 10-digit Indian number (or local format); no repeated digits (e.g., 9999999999) | Regex + Pattern | "Enter a valid mobile number." |
| Declarations (Checkbox) | Must be checked before submission | Required | "You must accept the declaration to proceed." |

**Business rules:**

- Incident date must be before the current date and after the policy start date.
- For auto policies, driver license and vehicle registration must be provided.
- If injury is reported, medical bills or hospital documents are mandatory.
- If "Third Party Involved" is "Yes", police report becomes required.
- Only one claim can be active at a time for the same incident on a policy.

### User Story 2: Backend Save Claim data and Fraud Detection

**Description:** As a backend developer, I want a fraud detection system in .NET or Java to save claims data and apply fraud detection rules. And should give Claim reference number back to User.

**Acceptance Criteria:**

- Real-time fraud detection applied based on predefined rules
- Fraud scores calculated for each claim

**Dependencies:** Requires a well-defined fraud detection algorithm and historical claims data.

**Business Rules:**

- Claims exceeding predefined thresholds must be flagged.
- Repeat claims within short timeframes require scrutiny.

### User Story 3: Claims Database

**Description:** As a data engineer, I want a SQL-based storage system for claims, historical records, and flagged transactions.

**Acceptance Criteria:**

- Claims data stored with full historical tracking.
- Fraud flags persist across claim records.
- Table to save predefined investigators details with username, email.
- Table to save predefined policies information.

### User Story 4: Automated Fraud Alerts

**Description:** As an insurance analyst, I want email notifications for high-risk claims so I can take quick action.

**Acceptance Criteria:**

- Notifications automatically sent when fraud scores exceed a threshold
- Alerts include claim details and fraud reasoning.

**Dependencies:** Requires fraud detection integration.

**Business Rules:**

- Emails sent for fraud scores above 75.
- Alerts generated within 5 minutes of claim analysis.

## Additional information

Add rules configuration Json file with predefined fraud detection rules : "Identify suspicious patterns such as frequent claims, threshold exceedances, customer mismatches, abnormal claim amounts "

```json
{
  "fraudDetectionRules": [
    {
      "ruleId": "FD001",
      "ruleName": "Duplicate Claims",
      "description": "Detects duplicate claims for the same incident or policyholder within a short time frame.",
      "conditions": {
        "policyNumber": "same",
        "dateOfIncident": "within_15_days",
        "claimType": "same"
      },
      "severity": "high",
      "weight": 0.9,
      "action": "flag_for_manual_review"
    },
    {
      "ruleId": "FD002",
      "ruleName": "Stolen Vehicle Recently Insured",
      "description": "Claim filed for theft of a vehicle insured within the last 30 days.",
      "conditions": {
        "policyStartDate": "within_30_days_of_claim",
        "claimType": "vehicle_theft"
      },
      "severity": "medium",
      "weight": 0.7,
      "action": "flag_for_investigation"
    },
    {
      "ruleId": "FD003",
      "ruleName": "Unusual Claim Time",
      "description": "Claim incident time is during odd hours (e.g., 12 AM - 4 AM).",
      "conditions": {
        "incidentTime": {
          "between": ["00:00", "04:00"]
        }
      },
      "severity": "low",
      "weight": 0.4,
      "action": "flag_for_review"
    },
    {
      "ruleId": "FD004",
      "ruleName": "Frequent Claims",
      "description": "More than 3 claims filed within the last 12 months by the same policyholder.",
      "conditions": {
        "claimsInLast12Months": {
          "greater_than": 3
        }
      },
      "severity": "medium",
      "weight": 0.6,
      "action": "flag_for_pattern_analysis"
    },
    {
      "ruleId": "FD005",
      "ruleName": "Delayed Claim Filing",
      "description": "Claim filed more than 60 days after incident date without valid justification.",
      "conditions": {
        "daysSinceIncident": {
          "greater_than": 60
        },
        "justificationProvided": false
      },
      "severity": "medium",
      "weight": 0.65,
      "action": "flag_for_delay_investigation"
    },
    {
      "ruleId": "FD006",
      "ruleName": "Invalid Police Report",
      "description": "Police report number or station does not exist or is unverifiable.",
      "conditions": {
        "policeReportVerified": false
      },
      "severity": "high",
      "weight": 0.95,
      "action": "flag_for_fraud"
    },
    {
      "ruleId": "FD007",
      "ruleName": "High Claim Amount vs Policy Sum Insured",
      "description": "Claim amount is close to or exceeds the sum insured within the first few months of policy start.",
      "conditions": {
        "claimAmountToSumInsuredRatio": {
          "greater_than": 0.9
        },
        "policyAgeInDays": {
          "less_than": 90
        }
      },
      "severity": "high",
      "weight": 0.88,
      "action": "flag_for_financial_review"
    },
    {
      "ruleId": "FD008",
      "ruleName": "Inconsistent Claimant Information",
      "description": "Claimant name, phone number, or email is different from policyholder without valid documentation.",
      "conditions": {
        "claimantIdentityMismatch": true,
        "supportingDocuments": false
      },
      "severity": "medium",
      "weight": 0.7,
      "action": "flag_for_identity_verification"
    }
  ]
}
```

## Solution Architecture

- **Frontend:** React based interactive UI to submit claim
- **Backend:** Develop using .NET or Java to process claim data, apply fraud detection rules
- **Database:** SQL storage for claims, historical records, and flagged transactions.
- **Rule-Based Fraud Detection:** Identify suspicious patterns such as frequent claims, threshold exceedances, customer mismatches, abnormal claim amounts
- **Automated Alerts:** Email notifications to flag high-risk claims
- **Unit Testing:** Generate unit test cases for sample application with 80% test coverage
- **Frameworks/ Design Patterns:** DAPR framework, Entity Framework

## Technical Requirements

Visual Studio Code/ IntelliJ, .NET / Java framework, React framework, SQL Express, SQL Management Studio, GitHub Copilot Chat Extension

## Deliverables

- Completely functional application built using .NET/Java/React framework/SQL Server
- GitHub Copilot prompts used to build sample application
- Summarization of GitHub Copilot capabilities considered for sample application
